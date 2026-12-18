import {
  type ColorMap,
  colorMap,
  colorsFor,
  type FxSettings,
  fxMoves,
  hasExtra,
  mix,
  NO_FX,
  noise,
  paintParticles,
  paintScanlines,
  paintScene,
  revealAt,
  type Rgb,
  silhouette,
} from "@/lib/gif-creator/effects"
import { captionGlyphs, captionWidth, GLYPH_H, GLYPH_W, glyphRows } from "@/lib/gif-creator/font"
import { type FrameShapeId, type LayoutId, type ModeId, type PresetId, presetFrames } from "@/lib/gif-creator/presets"
import type { RgbaSprite } from "@/lib/gif-creator/types"

/**
 * Builds every frame of a GIF from the 40x40 face and the Arena skin.
 *
 * Crisp by construction: each Normie pixel is always a whole `scale` x `scale` block, and
 * motion moves whole blocks by whole screen pixels, so nothing is ever blended or blurred.
 * All frames share one canvas size, worked out from every pose in the loop, so nothing is
 * clipped and the art never jumps. The preview plays these exact frames and the download
 * encodes these exact frames, so what you see is what you get.
 */

export type Rgba = readonly [number, number, number, number]
export type Role = "face" | "skin"

export interface ComposeInput {
  face: RgbaSprite | null
  skin: RgbaSprite | null
  mode: ModeId
  layout: LayoutId
  preset: PresetId
  scale: number
  background: Rgba
  caption: string
  shape?: FrameShapeId
  /** Scenes, particles, color moods and extras. Leave out for the plain art. */
  fx?: FxSettings
}

/** Frames a loop gets when the art holds still but an effect moves. */
export const STILL_FX_FRAMES = 24

export interface ComposedFrame {
  w: number
  h: number
  rgba: Uint8Array
  /** Which art is drawn this frame, for the on-screen labels. */
  roles: Role[]
}

interface Pose {
  /** Offset of the art's anchor, in screen pixels. Negative dy is up. */
  dx: number
  dy: number
  /** Screen pixels per Normie pixel this frame (Pulse changes it). */
  drawScale: number
  /** Share of columns shown, for the Turn and Flip squeeze. 1 is all of them. */
  colsFrac: number
  mirror: boolean
  rot: 0 | 90 | 180 | 270
  /** Glitch seed, or null for a clean frame. */
  glitch: number | null
  anchor: "bottom" | "center"
}

const CLEAN: Pose = { dx: 0, dy: 0, drawScale: 1, colsFrac: 1, mirror: false, rot: 0, glitch: null, anchor: "bottom" }

/** Most a Glitch row can move, in Normie pixels, either way. */
export const GLITCH_MAX = 3

const TAU = Math.PI * 2

function ease(x: number): number {
  return x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2
}

/** Small deterministic hash, so a Glitch looks random but every build is identical. */
function hash(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Row shift for one Glitch frame, in Normie pixels. Bands of 3 rows move together. */
export function glitchShift(row: number, seed: number): number {
  const band = Math.floor(row / 3)
  if (hash(seed, band) < 0.55) return 0
  return Math.round((hash(band, seed + 17) * 2 - 1) * GLITCH_MAX)
}

/** Glitch frames that break up; the rest stay clean so the glitch reads as a glitch. */
const GLITCH_FRAMES: Record<number, number> = { 3: 1, 4: 2, 8: 3, 9: 4, 10: 5 }

function flipAngle(t: number): number {
  if (t < 0.25) return 0
  if (t < 0.5) return Math.PI * ease((t - 0.25) / 0.25)
  if (t < 0.75) return Math.PI
  return Math.PI + Math.PI * ease((t - 0.75) / 0.25)
}

/** Which side the Face-to-Skin Flip shows at `frame`: face while the card faces front. */
export function flipShowsSkin(frame: number, frames: number): boolean {
  return Math.cos(flipAngle(frame / frames)) < 0
}

/** Pose of one frame. `t` runs from 0 to just under 1 across the loop. */
function poseAt(preset: PresetId, frame: number, frames: number, scale: number): Pose {
  const t = frames <= 1 ? 0 : frame / frames
  const s = scale
  switch (preset) {
    case "bounce":
      return { ...CLEAN, drawScale: s, dy: -Math.round(5 * s * Math.sin(Math.PI * t)) }
    case "float":
      return { ...CLEAN, drawScale: s, dy: Math.round(1.5 * s * Math.sin(TAU * t)) }
    case "sway":
      return {
        ...CLEAN,
        drawScale: s,
        dx: Math.round(2 * s * Math.sin(TAU * t)),
        dy: -Math.round(s * Math.abs(Math.sin(TAU * t))),
      }
    case "pulse": {
      const k = Math.max(1, Math.round(s / 4))
      return { ...CLEAN, anchor: "center", drawScale: Math.max(1, s + Math.round(k * Math.sin(TAU * t))) }
    }
    case "turn": {
      const c = Math.cos(TAU * t)
      return { ...CLEAN, drawScale: s, colsFrac: Math.abs(c), mirror: c < 0 }
    }
    case "spin": {
      const quarter = Math.floor(t * 4) % 4
      return { ...CLEAN, anchor: "center", drawScale: s, rot: ([0, 90, 180, 270] as const)[quarter] }
    }
    case "glitch":
      return { ...CLEAN, drawScale: s, glitch: GLITCH_FRAMES[frame] ?? null, dx: frame === 9 ? 2 * s : 0 }
    case "flip":
      return { ...CLEAN, drawScale: s, colsFrac: Math.abs(Math.cos(flipAngle(t))) }
    default:
      return { ...CLEAN, drawScale: s }
  }
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

function drawnCols(sprite: RgbaSprite, pose: Pose): number {
  return Math.max(1, Math.min(sprite.w, Math.round(sprite.w * pose.colsFrac)))
}

/** Where the art lands, relative to its rest anchor at (0, 0): the bottom-center of the resting art. */
function drawRect(sprite: RgbaSprite, pose: Pose, scale: number): Rect {
  const cols = drawnCols(sprite, pose)
  const sideways = pose.rot === 90 || pose.rot === 270
  const w = (sideways ? sprite.h : cols) * pose.drawScale
  const h = (sideways ? cols : sprite.h) * pose.drawScale
  const x = Math.round(-w / 2) + pose.dx
  const y = pose.anchor === "center" ? Math.round((-sprite.h * scale) / 2 - h / 2) + pose.dy : -h + pose.dy
  return { x, y, w, h }
}

/** Box the art can touch on this frame, glitch shifts included. */
function reach(sprite: RgbaSprite, pose: Pose, scale: number): Rect {
  const r = drawRect(sprite, pose, scale)
  if (pose.glitch === null) return r
  const extra = GLITCH_MAX * pose.drawScale
  return { x: r.x - extra, y: r.y, w: r.w + 2 * extra, h: r.h }
}

function union(a: Rect | null, b: Rect): Rect {
  if (!a) return b
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

function fillBlock(dst: Uint8Array, dstW: number, dstH: number, x: number, y: number, size: number, r: number, g: number, b: number) {
  const x0 = Math.max(0, x)
  const x1 = Math.min(dstW, x + size)
  const y1 = Math.min(dstH, y + size)
  for (let yy = Math.max(0, y); yy < y1; yy++) {
    let i = (yy * dstW + x0) * 4
    for (let xx = x0; xx < x1; xx++) {
      dst[i] = r
      dst[i + 1] = g
      dst[i + 2] = b
      dst[i + 3] = 255
      i += 4
    }
  }
}

interface PaintStyle {
  /** Recolors each art pixel (color moods). */
  map?: ColorMap | null
  /** Blends every pixel toward a color, for the trail's ghosts. */
  fade?: { to: Rgb; k: number }
  /** Teleport: share of pixels shown, and the color of the pixels beaming in or out. */
  reveal?: { amount: number; beam: Rgb; seed: number }
}

function paintSprite(
  dst: Uint8Array,
  dstW: number,
  dstH: number,
  sprite: RgbaSprite,
  pose: Pose,
  scale: number,
  ax: number,
  ay: number,
  style: PaintStyle = {},
) {
  const cols = drawnCols(sprite, pose)
  const r = drawRect(sprite, pose, scale)
  const left = ax + r.x
  const top = ay + r.y
  const rows = sprite.h
  const sideways = pose.rot === 90 || pose.rot === 270
  const unitsW = sideways ? rows : cols
  const unitsH = sideways ? cols : rows
  const d = pose.drawScale

  for (let uy = 0; uy < unitsH; uy++) {
    for (let ux = 0; ux < unitsW; ux++) {
      const lx = pose.mirror ? unitsW - 1 - ux : ux
      let cx: number
      let sy: number
      if (pose.rot === 0) {
        cx = lx
        sy = uy
      } else if (pose.rot === 90) {
        cx = uy
        sy = rows - 1 - lx
      } else if (pose.rot === 180) {
        cx = cols - 1 - lx
        sy = rows - 1 - uy
      } else {
        cx = cols - 1 - uy
        sy = lx
      }
      // A squeezed frame samples evenly across the full width, so a narrow Turn still reads as the art.
      const sx = cols === sprite.w ? cx : Math.min(sprite.w - 1, Math.floor(((cx + 0.5) * sprite.w) / cols))
      const si = (sy * sprite.w + sx) * 4
      if (sprite.rgba[si + 3] < 128) continue
      const shift = pose.glitch !== null && pose.rot === 0 ? glitchShift(sy, pose.glitch) * d : 0
      let lift = 0
      let c: Rgb = [sprite.rgba[si], sprite.rgba[si + 1], sprite.rgba[si + 2]]
      if (style.reveal) {
        const n = noise(sx, sy, style.reveal.seed)
        const edge = n - style.reveal.amount
        if (edge >= 0) {
          // Pixels just past the edge beam upward in a streak; the rest are not there yet.
          if (edge > 0.2 || style.reveal.amount <= 0) continue
          lift = Math.round((edge / 0.2) * 10) * d
          c = style.reveal.beam
        }
      }
      if (lift === 0 && style.map) c = style.map(c[0], c[1], c[2], sy)
      if (style.fade) c = mix(c, style.fade.to, style.fade.k)
      fillBlock(dst, dstW, dstH, left + ux * d + shift, top + uy * d - lift, d, c[0], c[1], c[2])
    }
  }
}

function captionInk(bg: Rgba): { fill: Rgba; halo: Rgba } {
  const ink: Rgba = [14, 14, 16, 255]
  const paper: Rgba = [240, 241, 240, 255]
  if (bg[3] === 0) return { fill: paper, halo: ink }
  const lum = (bg[0] * 299 + bg[1] * 587 + bg[2] * 114) / 1000
  return lum > 150 ? { fill: ink, halo: paper } : { fill: paper, halo: ink }
}

function paintCaption(dst: Uint8Array, dstW: number, dstH: number, text: string, originX: number, originY: number, scale: number, bg: Rgba) {
  const { fill, halo } = captionInk(bg)
  const glyphs = captionGlyphs(text)
  // Halo first, then the letters, so the caption reads on any background.
  for (const pass of [0, 1] as const) {
    glyphs.forEach((ch, index) => {
      const rows = glyphRows(ch)
      if (!rows) return
      const gx = originX + index * (GLYPH_W + 1) * scale
      for (let row = 0; row < GLYPH_H; row++) {
        const bits = rows[row] ?? 0
        for (let col = 0; col < GLYPH_W; col++) {
          if ((bits & (1 << (4 - col))) === 0) continue
          const px = gx + col * scale
          const py = originY + row * scale
          if (pass === 1) {
            fillBlock(dst, dstW, dstH, px, py, scale, fill[0], fill[1], fill[2])
            continue
          }
          for (const [hx, hy] of [
            [-scale, 0],
            [scale, 0],
            [0, -scale],
            [0, scale],
          ] as const) {
            fillBlock(dst, dstW, dstH, px + hx, py + hy, scale, halo[0], halo[1], halo[2])
          }
        }
      }
    })
  }
}

interface Track {
  role: Role
  sprite: RgbaSprite
}

type Beat = Array<{ track: Track; pose: Pose }>

/** Plan the loop: which art goes in which slot on each frame, and its pose. */
function plan(input: ComposeInput, scale: number): { slotCount: number; beats: Beat[] } {
  const face: Track | null = input.face ? { role: "face", sprite: input.face } : null
  const skin: Track | null = input.skin ? { role: "skin", sprite: input.skin } : null

  if (input.preset === "flip" && face && skin) {
    const n = presetFrames("flip")
    const beats: Beat[] = []
    for (let f = 0; f < n; f++) beats.push([{ track: flipShowsSkin(f, n) ? skin : face, pose: poseAt("flip", f, n, scale) }])
    return { slotCount: 1, beats }
  }

  // A Flip with one side missing plays as a Turn of the art that is there.
  const preset: PresetId = input.preset === "flip" ? "turn" : input.preset
  const frames = preset === "still" && fxMoves(input.fx ?? NO_FX) ? STILL_FX_FRAMES : presetFrames(preset)
  let tracks: Track[]
  if (input.mode === "face") tracks = face ? [face] : skin ? [skin] : []
  else if (input.mode === "skin") tracks = skin ? [skin] : face ? [face] : []
  else tracks = [face, skin].filter((t): t is Track => t !== null)
  if (tracks.length === 0) return { slotCount: 0, beats: [] }

  const beats: Beat[] = []
  if (tracks.length > 1 && input.layout === "swap") {
    // One full loop of each, so the change lands on a rest pose instead of strobing every frame.
    for (const track of tracks) {
      for (let f = 0; f < frames; f++) beats.push([{ track, pose: poseAt(preset, f, frames, scale) }])
    }
    return { slotCount: 1, beats }
  }
  for (let f = 0; f < frames; f++) beats.push(tracks.map((track) => ({ track, pose: poseAt(preset, f, frames, scale) })))
  return { slotCount: tracks.length, beats }
}

/** Shake: a small jolt of the whole camera on some frames. Same jolt every build. */
function addShake(beats: Beat[], scale: number) {
  beats.forEach((beat, b) => {
    if (noise(b, 91) < 0.4) return
    const dx = Math.round((noise(b, 92) * 2 - 1) * 1.4) * scale
    const dy = Math.round((noise(b, 93) * 2 - 1) * 1.4) * scale
    beat.forEach((slot) => {
      slot.pose = { ...slot.pose, dx: slot.pose.dx + dx, dy: slot.pose.dy + dy }
    })
  })
}

/** Every frame of the GIF, all the same size. Empty when there is no art. */
export function composeFrames(input: ComposeInput): ComposedFrame[] {
  const scale = Math.max(1, Math.min(16, Math.floor(input.scale)))
  const fx = input.fx ?? NO_FX
  const { slotCount, beats } = plan(input, scale)
  if (slotCount === 0 || beats.length === 0) return []
  if (hasExtra(fx, "shake")) addShake(beats, scale)
  const aura = hasExtra(fx, "aura")
  // The glow reaches 2 Normie pixels past the art, at the largest size a Pulse draws it.
  const auraRoom = aura ? 2 * (scale + Math.max(1, Math.round(scale / 4))) : 0

  // Reach of each slot over the whole loop, relative to that slot's anchor.
  const reaches: Rect[] = []
  for (let s = 0; s < slotCount; s++) {
    let box: Rect | null = null
    for (const beat of beats) {
      const slot = beat[s]
      if (slot) box = union(box, reach(slot.track.sprite, slot.pose, scale))
    }
    reaches.push(box ?? { x: 0, y: 0, w: 0, h: 0 })
  }

  const margin = 2 * scale + auraRoom
  const gap = 3 * scale + 2 * auraRoom
  const above = Math.max(...reaches.map((r) => -r.y))
  const below = Math.max(...reaches.map((r) => r.y + r.h))
  const artH = above + below
  const anchorsX: number[] = []
  let cursor = margin
  reaches.forEach((r, i) => {
    anchorsX.push(cursor - r.x)
    cursor += r.w + (i < reaches.length - 1 ? gap : 0)
  })
  const artW = cursor + margin

  const caption = input.caption.trim()
  const capUnits = caption ? captionWidth(caption) : 0
  const capScale = capUnits > 0 ? Math.max(1, Math.min(Math.round(scale / 2.5), Math.floor((artW - 2 * margin) / capUnits))) : 0
  const capW = capUnits * capScale
  const capBlock = capW > 0 ? 2 * capScale + GLYPH_H * capScale + capScale : 0

  let w = Math.max(artW, capW + 2 * margin)
  let h = margin + artH + capBlock + margin
  let offX = Math.floor((w - artW) / 2)
  let offY = 0
  if (input.shape === "square") {
    const side = Math.max(w, h)
    offX += Math.floor((side - w) / 2)
    offY = Math.floor((side - h) / 2)
    w = side
    h = side
  }
  const anchorY = offY + margin + above

  const bg = input.background
  const blank = new Uint8Array(w * h * 4)
  if (bg[3] !== 0) {
    for (let i = 0; i < w * h; i++) {
      blank[i * 4] = bg[0]
      blank[i * 4 + 1] = bg[1]
      blank[i * 4 + 2] = bg[2]
      blank[i * 4 + 3] = 255
    }
  }

  const base: Rgb = bg[3] === 0 ? [14, 14, 16] : [bg[0], bg[1], bg[2]]
  const n = beats.length
  const moving = input.preset !== "still" && n > 1
  const trail = hasExtra(fx, "trail") && moving
  const auraColor = colorsFor(fx, "aura")[0]
  const glows = new Map<RgbaSprite, { inner: RgbaSprite; outer: RgbaSprite }>()
  const glowFor = (sprite: RgbaSprite) => {
    let g = glows.get(sprite)
    if (!g) {
      g = { inner: silhouette(sprite, 1, auraColor), outer: silhouette(sprite, 2, mix(auraColor, base, 0.5)) }
      glows.set(sprite, g)
    }
    return g
  }
  const reveal = hasExtra(fx, "dissolve")
  const beam = colorsFor(fx, "beam")[0]

  return beats.map((beat, b) => {
    const t = b / n
    const rgba = new Uint8Array(blank)
    const cv = { w, h, rgba, cell: scale }
    const roles: Role[] = []
    const map = colorMap(fx, t)
    if (fx.scene !== "none") paintScene(cv, fx, t, base)

    if (trail) {
      // Two fading ghosts of the last two frames, oldest first.
      for (const [back, k] of [
        [2, 0.72],
        [1, 0.5],
      ] as const) {
        const g = (b - back + n) % n
        const amount = reveal ? revealAt(g / n) : 1
        beats[g].forEach((slot, i) => {
          if (i >= slotCount || amount <= 0) return
          paintSprite(rgba, w, h, slot.track.sprite, slot.pose, scale, offX + anchorsX[i], anchorY, {
            map,
            fade: { to: base, k },
            reveal: reveal ? { amount, beam, seed: i * 7 + 3 } : undefined,
          })
        })
      }
    }

    beat.forEach((slot, i) => {
      roles.push(slot.track.role)
      const ax = offX + anchorsX[i]
      const amount = reveal ? revealAt(t) : 1
      if (aura && amount > 0) {
        const g = glowFor(slot.track.sprite)
        const pulse = Math.sin(Math.PI * 2 * t) > -0.2
        for (const [sprite, r] of pulse ? ([[g.outer, 2], [g.inner, 1]] as const) : ([[g.inner, 1]] as const)) {
          // The padded outline sits r Normie pixels lower, so it lines up with the art.
          const lower = slot.pose.anchor === "center" ? r * scale : r * slot.pose.drawScale
          paintSprite(rgba, w, h, sprite, { ...slot.pose, glitch: null, dy: slot.pose.dy + lower }, scale, ax, anchorY)
        }
      }
      paintSprite(rgba, w, h, slot.track.sprite, slot.pose, scale, ax, anchorY, {
        map,
        reveal: reveal ? { amount, beam, seed: i * 7 + 3 } : undefined,
      })
    })

    paintParticles(cv, fx, t, b)
    if (hasExtra(fx, "crt")) paintScanlines(cv)
    if (capW > 0) {
      const x = Math.floor((w - capW) / 2)
      const y = offY + margin + artH + 2 * capScale
      paintCaption(rgba, w, h, caption, x, y, capScale, fx.scene === "none" ? bg : [0, 0, 0, 0])
    }
    return { w, h, rgba, roles }
  })
}
