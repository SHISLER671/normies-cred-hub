import { captionGlyphs, captionWidth, GLYPH_H, GLYPH_W, glyphRows } from "@/lib/gif-creator/font"
import { FRAME_COUNT, type LayoutId, type ModeId, type PresetId } from "@/lib/gif-creator/presets"
import type { RgbaSprite } from "@/lib/gif-creator/types"

export interface ComposeInput {
  face: RgbaSprite | null
  skin: RgbaSprite | null
  mode: ModeId
  layout: LayoutId
  preset: PresetId
  frame: number
  scale: number
  background: readonly [number, number, number, number]
  caption: string
}

export interface ComposedFrame {
  w: number
  h: number
  rgba: Uint8Array
  /** Which art is actually drawn this frame, for the on-screen labels. */
  roles: Array<"face" | "skin">
}

const BOUNCE = [0, 1, 2, 1, 0, -1, -2, -1]
const PULSE = [0, 1, 2, 1, 0, -1, -2, -1]
const NOD = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: -1, y: -1 },
  { x: 0, y: -1 },
  { x: 0, y: 0 },
]
const SPIN: Array<0 | 90 | 180 | 270> = [0, 90, 180, 270, 0, 90, 180, 270]

/** Horizontal shift, in source pixels, for one row of a Glitch frame. */
export function glitchDx(y: number, frame: number): number {
  const band = Math.floor(y / 3)
  const slot = (band + frame) % 4
  if (slot === 0) return frame % 2 === 0 ? 2 : -2
  if (slot === 1) return 1
  return 0
}

interface Pose {
  slotW: number
  slotH: number
  dx: number
  dy: number
  scale: number
  rot: 0 | 90 | 180 | 270
  flipX: boolean
  cols: number | null
  glitchFrame: number | null
}

function pose(sprite: RgbaSprite, preset: PresetId, frame: number, scale: number, flip: { frac: number; mirror: boolean } | null): Pose {
  if (preset === "bounce") {
    return {
      slotW: sprite.w * scale,
      slotH: sprite.h * scale + 4 * scale,
      dx: 0,
      dy: (2 + BOUNCE[frame]) * scale,
      scale,
      rot: 0,
      flipX: false,
      cols: null,
      glitchFrame: null,
    }
  }
  if (preset === "wobble") {
    return {
      slotW: sprite.w * scale + 2 * scale,
      slotH: sprite.h * scale + 2 * scale,
      dx: (1 + NOD[frame].x) * scale,
      dy: (1 + NOD[frame].y) * scale,
      scale,
      rot: 0,
      flipX: false,
      cols: null,
      glitchFrame: null,
    }
  }
  if (preset === "pulse") {
    const maxScale = scale + 2
    const drawScale = Math.max(1, scale + PULSE[frame])
    const dw = sprite.w * drawScale
    const dh = sprite.h * drawScale
    return {
      slotW: sprite.w * maxScale,
      slotH: sprite.h * maxScale,
      dx: Math.floor((sprite.w * maxScale - dw) / 2),
      dy: Math.floor((sprite.h * maxScale - dh) / 2),
      scale: drawScale,
      rot: 0,
      flipX: false,
      cols: null,
      glitchFrame: null,
    }
  }
  if (preset === "glitch") {
    return {
      slotW: sprite.w * scale + 4 * scale,
      slotH: sprite.h * scale,
      dx: 2 * scale,
      dy: 0,
      scale,
      rot: 0,
      flipX: false,
      cols: null,
      glitchFrame: frame,
    }
  }
  if (preset === "spin") {
    const side = Math.max(sprite.w, sprite.h) * scale
    const rot = SPIN[frame]
    const rotW = rot === 90 || rot === 270 ? sprite.h : sprite.w
    const rotH = rot === 90 || rot === 270 ? sprite.w : sprite.h
    return {
      slotW: side,
      slotH: side,
      dx: Math.floor((side - rotW * scale) / 2),
      dy: Math.floor((side - rotH * scale) / 2),
      scale,
      rot,
      flipX: false,
      cols: null,
      glitchFrame: null,
    }
  }
  const frac = flip?.frac ?? 1
  const cols = frac >= 0.999 ? null : Math.max(1, Math.round(sprite.w * frac))
  const dw = (cols ?? sprite.w) * scale
  const slotW = sprite.w * scale
  return {
    slotW,
    slotH: sprite.h * scale,
    dx: Math.floor((slotW - dw) / 2),
    dy: 0,
    scale,
    rot: 0,
    flipX: Boolean(flip?.mirror),
    cols,
    glitchFrame: null,
  }
}

interface Shown {
  role: "face" | "skin"
  sprite: RgbaSprite
  flip: { frac: number; mirror: boolean } | null
}

function flipSingle(frame: number): { frac: number; mirror: boolean } {
  const fracs = [1, 0.45, 0.12, 0.12, 0.45, 1, 1, 1]
  return { frac: fracs[frame], mirror: frame >= 3 && frame <= 6 }
}

function shown(input: ComposeInput, frame: number): Shown[] {
  const { face, skin, mode, layout, preset } = input
  if (preset === "flip" && mode === "both" && face && skin) {
    const table: Array<{ role: "face" | "skin"; frac: number; mirror: boolean }> = [
      { role: "face", frac: 1, mirror: false },
      { role: "face", frac: 0.45, mirror: false },
      { role: "face", frac: 0.12, mirror: false },
      { role: "skin", frac: 0.12, mirror: true },
      { role: "skin", frac: 1, mirror: true },
      { role: "skin", frac: 0.12, mirror: true },
      { role: "face", frac: 0.12, mirror: false },
      { role: "face", frac: 1, mirror: false },
    ]
    const step = table[frame]
    const sprite = step.role === "skin" ? skin : face
    return [{ role: step.role, sprite, flip: { frac: step.frac, mirror: step.mirror } }]
  }

  const want: Array<"face" | "skin"> =
    mode === "face" ? ["face"] : mode === "skin" ? ["skin"] : layout === "swap" || preset === "flip" ? [frame % 2 === 0 ? "face" : "skin"] : ["face", "skin"]

  const out: Shown[] = []
  for (const role of want) {
    const sprite = role === "face" ? face : skin
    if (!sprite) continue
    out.push({ role, sprite, flip: preset === "flip" ? flipSingle(frame) : null })
  }
  if (out.length === 0 && face) out.push({ role: "face", sprite: face, flip: preset === "flip" ? flipSingle(frame) : null })
  return out
}

interface Placed extends Pose {
  role: "face" | "skin"
  sprite: RgbaSprite
  x: number
  y: number
}

function arrange(input: ComposeInput, frame: number): { w: number; h: number; placed: Placed[] } {
  const items = shown(input, frame)
  if (items.length === 0) {
    const side = 40 * input.scale
    return { w: side, h: side, placed: [] }
  }
  const poses = items.map((item) => ({ ...item, ...pose(item.sprite, input.preset, frame, input.scale, item.flip) }))
  const gap = input.scale * 2
  const row = items.length > 1
  if (!row) {
    const only = poses[0]
    let maxW = only.slotW
    let maxH = only.slotH
    const other = only.role === "face" ? input.skin : input.face
    if (other && input.mode === "both") {
      const alt = pose(other, input.preset, frame, input.scale, only.flip)
      maxW = Math.max(maxW, alt.slotW)
      maxH = Math.max(maxH, alt.slotH)
    }
    return {
      w: maxW,
      h: maxH,
      placed: [
        {
          ...only,
          x: Math.floor((maxW - only.slotW) / 2) + only.dx,
          y: Math.floor((maxH - only.slotH) / 2) + only.dy,
        },
      ],
    }
  }
  const h = Math.max(...poses.map((p) => p.slotH))
  let cursor = 0
  const placed: Placed[] = poses.map((p, i) => {
    const at: Placed = { ...p, x: cursor + p.dx, y: Math.floor((h - p.slotH) / 2) + p.dy }
    cursor += p.slotW + (i < poses.length - 1 ? gap : 0)
    return at
  })
  return { w: cursor, h, placed }
}

function paintSprite(dst: Uint8Array, dstW: number, dstH: number, p: Placed) {
  const srcCols = p.cols ?? p.sprite.w
  const srcRows = p.sprite.h
  const rotW = p.rot === 90 || p.rot === 270 ? srcRows : srcCols
  const rotH = p.rot === 90 || p.rot === 270 ? srcCols : srcRows
  const dw = rotW * p.scale
  const dh = rotH * p.scale
  const x0 = Math.floor((p.sprite.w - srcCols) / 2)

  for (let py = 0; py < dh; py++) {
    for (let px = 0; px < dw; px++) {
      let lx = px
      const ly = py
      if (p.flipX) lx = dw - 1 - lx
      const rx = Math.floor(lx / p.scale)
      const ry = Math.floor(ly / p.scale)
      let sx: number
      let sy: number
      if (p.rot === 0) {
        sx = rx
        sy = ry
      } else if (p.rot === 90) {
        sx = ry
        sy = srcRows - 1 - rx
      } else if (p.rot === 180) {
        sx = srcCols - 1 - rx
        sy = srcRows - 1 - ry
      } else {
        sx = srcCols - 1 - ry
        sy = rx
      }
      sx += x0
      if (p.glitchFrame !== null && p.rot === 0) sx -= glitchDx(sy, p.glitchFrame)
      if (sx < 0 || sy < 0 || sx >= p.sprite.w || sy >= p.sprite.h) continue
      const si = (sy * p.sprite.w + sx) * 4
      if (p.sprite.rgba[si + 3] < 128) continue
      const ox = p.x + px
      const oy = p.y + py
      if (ox < 0 || oy < 0 || ox >= dstW || oy >= dstH) continue
      const di = (oy * dstW + ox) * 4
      dst[di] = p.sprite.rgba[si]
      dst[di + 1] = p.sprite.rgba[si + 1]
      dst[di + 2] = p.sprite.rgba[si + 2]
      dst[di + 3] = 255
    }
  }
}

function captionInk(bg: readonly [number, number, number, number]): { fill: [number, number, number, number]; halo: [number, number, number, number] } {
  const ink: [number, number, number, number] = [26, 27, 28, 255]
  const paper: [number, number, number, number] = [227, 229, 228, 255]
  if (bg[3] === 0) return { fill: ink, halo: paper }
  const lum = (bg[0] * 299 + bg[1] * 587 + bg[2] * 114) / 1000
  return lum > 150 ? { fill: ink, halo: paper } : { fill: paper, halo: ink }
}

function stamp(dst: Uint8Array, dstW: number, dstH: number, x: number, y: number, scale: number, color: [number, number, number, number]) {
  for (let yy = 0; yy < scale; yy++) {
    for (let xx = 0; xx < scale; xx++) {
      const ox = x + xx
      const oy = y + yy
      if (ox < 0 || oy < 0 || ox >= dstW || oy >= dstH) continue
      const i = (oy * dstW + ox) * 4
      dst[i] = color[0]
      dst[i + 1] = color[1]
      dst[i + 2] = color[2]
      dst[i + 3] = color[3]
    }
  }
}

function paintCaption(
  dst: Uint8Array,
  dstW: number,
  dstH: number,
  text: string,
  originX: number,
  originY: number,
  scale: number,
  bg: readonly [number, number, number, number],
) {
  const { fill, halo } = captionInk(bg)
  const glyphs = captionGlyphs(text)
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
        for (const [hx, hy] of [
          [-scale, 0],
          [scale, 0],
          [0, -scale],
          [0, scale],
        ] as const) {
          stamp(dst, dstW, dstH, px + hx, py + hy, scale, halo)
        }
      }
    }
  })
  glyphs.forEach((ch, index) => {
    const rows = glyphRows(ch)
    if (!rows) return
    const gx = originX + index * (GLYPH_W + 1) * scale
    for (let row = 0; row < GLYPH_H; row++) {
      const bits = rows[row] ?? 0
      for (let col = 0; col < GLYPH_W; col++) {
        if ((bits & (1 << (4 - col))) === 0) continue
        stamp(dst, dstW, dstH, gx + col * scale, originY + row * scale, scale, fill)
      }
    }
  })
}

/** One full GIF frame. Same pixel math the preview draws, so the download matches the screen. */
export function composeFrame(input: ComposeInput): ComposedFrame {
  const frame = ((input.frame % FRAME_COUNT) + FRAME_COUNT) % FRAME_COUNT
  const scale = Math.max(1, Math.floor(input.scale))
  const arranged = arrange({ ...input, scale }, frame)
  const caption = input.caption.trim()
  const capScale = scale >= 4 ? 2 : 1
  const capW = caption ? captionWidth(caption) * capScale : 0
  const capH = caption ? GLYPH_H * capScale : 0
  const gap = caption ? capScale * 2 : 0
  const w = Math.max(arranged.w, capW + capScale * 2)
  const h = arranged.h + gap + capH
  const rgba = new Uint8Array(w * h * 4)
  const bg = input.background
  if (bg[3] !== 0) {
    for (let i = 0; i < w * h; i++) {
      const o = i * 4
      rgba[o] = bg[0]
      rgba[o + 1] = bg[1]
      rgba[o + 2] = bg[2]
      rgba[o + 3] = 255
    }
  }
  const contentX = Math.floor((w - arranged.w) / 2)
  for (const p of arranged.placed) {
    paintSprite(rgba, w, h, { ...p, x: p.x + contentX })
  }
  if (caption && capW > 0) {
    const x = Math.floor((w - capW) / 2)
    const y = arranged.h + gap
    paintCaption(rgba, w, h, caption, x, y, capScale, bg)
  }
  return { w, h, rgba, roles: arranged.placed.map((p) => p.role) }
}
