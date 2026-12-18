import type { RgbaSprite } from "@/lib/gif-creator/types"

/**
 * Effects for the GIF Creator: scenes behind the art, particles in front of it, color moods,
 * and extras like a glow or a trail. Everything is drawn in whole "cells" (one Normie pixel at
 * the chosen size), so effects look like part of the pixel art, and every moving effect loops
 * exactly once per GIF loop, so the GIF never jumps when it starts over.
 *
 * Pure functions only: the preview and the download both draw from here, and the tests run
 * the same code.
 */

export const SCENES = [
  { id: "none", label: "None" },
  { id: "stars", label: "Night sky" },
  { id: "grid", label: "Retro grid" },
  { id: "sunset", label: "Sunset" },
  { id: "rays", label: "Sun rays" },
] as const
export type SceneId = (typeof SCENES)[number]["id"]

export const PARTICLES = [
  { id: "none", label: "None" },
  { id: "sparkles", label: "Sparkles" },
  { id: "hearts", label: "Hearts" },
  { id: "confetti", label: "Confetti" },
  { id: "snow", label: "Snow" },
  { id: "embers", label: "Embers" },
] as const
export type ParticleId = (typeof PARTICLES)[number]["id"]

export const COLORS = [
  { id: "none", label: "Original" },
  { id: "rainbow", label: "Rainbow" },
  { id: "neon", label: "Neon" },
  { id: "gold", label: "Gold" },
  { id: "duo", label: "Two-tone" },
  { id: "invert", label: "Flash" },
] as const
export type ColorId = (typeof COLORS)[number]["id"]

export const EXTRAS = [
  { id: "aura", label: "Glow" },
  { id: "trail", label: "Trail" },
  { id: "shake", label: "Shake" },
  { id: "dissolve", label: "Teleport" },
  { id: "crt", label: "Scanlines" },
] as const
export type ExtraId = (typeof EXTRAS)[number]["id"]

export type Rgb = readonly [number, number, number]

export interface FxSettings {
  scene: SceneId
  particles: ParticleId
  color: ColorId
  /** Sorted and without repeats, so equal settings compare equal. */
  extras: ExtraId[]
  /** Up to 4 custom colors. Empty means each effect uses its own colors. */
  palette: Rgb[]
}

export const NO_FX: FxSettings = { scene: "none", particles: "none", color: "none", extras: [], palette: [] }

export const MAX_PALETTE = 4

export function hasExtra(fx: FxSettings, id: ExtraId): boolean {
  return fx.extras.includes(id)
}

/** True when any effect changes from frame to frame, so a Still GIF needs frames. */
export function fxMoves(fx: FxSettings): boolean {
  return (
    fx.scene === "stars" ||
    fx.scene === "grid" ||
    fx.scene === "rays" ||
    fx.scene === "sunset" ||
    fx.particles !== "none" ||
    fx.color === "rainbow" ||
    fx.color === "neon" ||
    fx.color === "invert" ||
    fx.extras.some((e) => e !== "trail" && e !== "crt")
  )
}

export function fxIsOff(fx: FxSettings): boolean {
  return fx.scene === "none" && fx.particles === "none" && fx.color === "none" && fx.extras.length === 0 && fx.palette.length === 0
}

export function parseHex(raw: string | null | undefined): Rgb | null {
  if (typeof raw !== "string") return null
  const m = raw.trim().match(/^#?([0-9a-f]{6}|[0-9a-f]{3})$/i)
  if (!m) return null
  let h = m[1]
  if (h.length === 3) h = h.replace(/./g, (c) => c + c)
  const n = parseInt(h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function toHex(c: Rgb): string {
  return c.map((v) => v.toString(16).padStart(2, "0")).join("")
}

export function cleanExtras(list: readonly string[]): ExtraId[] {
  return EXTRAS.map((e) => e.id).filter((id) => list.includes(id))
}

export function cleanPalette(list: ReadonlyArray<string | Rgb>): Rgb[] {
  const out: Rgb[] = []
  for (const item of list) {
    const c = typeof item === "string" ? parseHex(item) : item
    if (!c || out.length >= MAX_PALETTE) continue
    if (!out.some((o) => o[0] === c[0] && o[1] === c[1] && o[2] === c[2])) out.push(c)
  }
  return out
}

// ----- colors -----

const DEFAULTS: Record<string, Rgb[]> = {
  sparkles: [
    [242, 210, 122],
    [240, 241, 240],
    [240, 160, 180],
  ],
  hearts: [
    [224, 90, 122],
    [240, 138, 160],
    [196, 60, 92],
  ],
  confetti: [
    [196, 163, 90],
    [224, 90, 122],
    [138, 92, 194],
    [58, 163, 90],
    [240, 241, 240],
  ],
  snow: [
    [240, 241, 240],
    [200, 208, 220],
  ],
  embers: [
    [255, 179, 71],
    [255, 122, 60],
    [255, 211, 110],
  ],
  stars: [
    [240, 241, 240],
    [242, 210, 122],
  ],
  grid: [
    [224, 90, 168],
    [242, 166, 90],
    [26, 15, 46],
  ],
  sunset: [
    [42, 20, 64],
    [90, 32, 96],
    [168, 64, 90],
    [224, 120, 80],
    [242, 176, 90],
  ],
  rays: [[196, 163, 90]],
  neon: [
    [255, 79, 163],
    [155, 92, 255],
    [255, 209, 102],
  ],
  duo: [
    [46, 26, 71],
    [242, 210, 122],
  ],
  aura: [[242, 210, 122]],
  beam: [[242, 210, 122]],
}

/** Colors for one effect: the custom palette when there is one, otherwise the effect's own. */
export function colorsFor(fx: FxSettings, kind: keyof typeof DEFAULTS): Rgb[] {
  return fx.palette.length > 0 ? fx.palette : DEFAULTS[kind]
}

export function mix(a: Rgb, b: Rgb, k: number): Rgb {
  return [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)]
}

function lum(r: number, g: number, b: number): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}

function hsl(h: number, s: number, l: number): Rgb {
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => {
    const k = (n + h * 12) % 12
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [f(0), f(8), f(4)]
}

/** A color mood maps each art color by brightness, in 4 steps, so the palette stays small. */
export type ColorMap = (r: number, g: number, b: number, row: number) => Rgb

export function colorMap(fx: FxSettings, t: number): ColorMap | null {
  // Stretch brightness so Normie gray reads as fully dark and its light ground as fully light.
  const step = (r: number, g: number, b: number) => Math.round(Math.max(0, Math.min(1, (lum(r, g, b) - 0.25) / 0.55)) * 3) / 3
  switch (fx.color) {
    case "rainbow":
      return (r, g, b, row) => {
        // A diagonal rainbow that sweeps once per loop. 12 hues keep the GIF palette small.
        const hue = Math.floor(((t + row / 80) % 1) * 12) / 12
        return mix(hsl(hue, 0.85, 0.42), hsl(hue, 0.7, 0.88), step(r, g, b))
      }
    case "neon": {
      const pal = colorsFor(fx, "neon")
      const glow = pal[Math.floor(t * pal.length * 2) % pal.length]
      const dark: Rgb = [18, 10, 26]
      return (r, g, b) => mix(glow, dark, step(r, g, b))
    }
    case "gold":
      return (r, g, b) => mix([42, 29, 8], [242, 210, 122], step(r, g, b))
    case "duo": {
      const pal = colorsFor(fx, "duo")
      const a = pal[0]
      const z = pal[1] ?? mix(pal[0], [240, 241, 240], 0.7)
      return (r, g, b) => mix(a, z, step(r, g, b))
    }
    case "invert":
      // One short flash a loop. The shortest loop is about half a second, so this stays under three flashes a second.
      return t >= 0.5 && t < 0.63 ? (r, g, b) => [255 - r, 255 - g, 255 - b] : null
    default:
      return null
  }
}

// ----- drawing helpers -----

/** Deterministic noise in [0, 1): the same settings always draw the same GIF. */
export function noise(a: number, b: number, c = 0): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export interface Canvas {
  w: number
  h: number
  rgba: Uint8Array
  cell: number
}

/** Paint one cell (cx, cy are in cells). */
function cellAt(cv: Canvas, cx: number, cy: number, c: Rgb) {
  const size = cv.cell
  const x0 = Math.max(0, cx * size)
  const y0 = Math.max(0, cy * size)
  const x1 = Math.min(cv.w, cx * size + size)
  const y1 = Math.min(cv.h, cy * size + size)
  for (let y = y0; y < y1; y++) {
    let i = (y * cv.w + x0) * 4
    for (let x = x0; x < x1; x++) {
      cv.rgba[i] = c[0]
      cv.rgba[i + 1] = c[1]
      cv.rgba[i + 2] = c[2]
      cv.rgba[i + 3] = 255
      i += 4
    }
  }
}

function cols(cv: Canvas) {
  return Math.ceil(cv.w / cv.cell)
}
function rows(cv: Canvas) {
  return Math.ceil(cv.h / cv.cell)
}

function line(cv: Canvas, x0: number, y0: number, x1: number, y1: number, c: Rgb) {
  let x = Math.round(x0)
  let y = Math.round(y0)
  const xe = Math.round(x1)
  const ye = Math.round(y1)
  const dx = Math.abs(xe - x)
  const dy = -Math.abs(ye - y)
  const sx = x < xe ? 1 : -1
  const sy = y < ye ? 1 : -1
  let err = dx + dy
  for (let guard = 0; guard < 4000; guard++) {
    cellAt(cv, x, y, c)
    if (x === xe && y === ye) break
    const e2 = 2 * err
    if (e2 >= dy) {
      err += dy
      x += sx
    }
    if (e2 <= dx) {
      err += dx
      y += sy
    }
  }
}

// ----- scenes (behind the art) -----

/** `t` runs from 0 to just under 1 across the loop. `base` is the plain background color. */
export function paintScene(cv: Canvas, fx: FxSettings, t: number, base: Rgb) {
  const C = cols(cv)
  const R = rows(cv)
  switch (fx.scene) {
    case "stars": {
      const pal = colorsFor(fx, "stars")
      const sky = fx.palette.length > 0 ? mix(base, [8, 6, 20], 0.6) : ([12, 10, 28] as Rgb)
      for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) cellAt(cv, x, y, sky)
      const n = Math.max(10, Math.round((C * R) / 28))
      for (let i = 0; i < n; i++) {
        const x = Math.floor(noise(i, 1) * C)
        const y = Math.floor(noise(i, 2) * R)
        const glow = Math.sin(Math.PI * 2 * (t * (1 + (i % 2)) + noise(i, 3)))
        const c = pal[i % pal.length]
        if (glow > 0.55) {
          cellAt(cv, x, y, c)
          if (noise(i, 4) < 0.18) {
            const dim = mix(c, sky, 0.5)
            cellAt(cv, x - 1, y, dim)
            cellAt(cv, x + 1, y, dim)
            cellAt(cv, x, y - 1, dim)
            cellAt(cv, x, y + 1, dim)
          }
        } else if (glow > -0.3) {
          cellAt(cv, x, y, mix(c, sky, 0.6))
        }
      }
      return
    }
    case "grid": {
      const pal = colorsFor(fx, "grid")
      const lineC = pal[0]
      const sun = pal[1] ?? pal[0]
      const sky = pal[2] ?? ([26, 15, 46] as Rgb)
      const floor: Rgb = mix(sky, [0, 0, 0], 0.55)
      const hz = Math.floor(R * 0.55)
      for (let y = 0; y < R; y++) {
        const c = y < hz ? mix(sky, mix(sky, lineC, 0.35), Math.floor((y / hz) * 4) / 4) : floor
        for (let x = 0; x < C; x++) cellAt(cv, x, y, c)
      }
      // Sun with the classic cut-out stripes near its base.
      const cx = C / 2
      const rad = Math.max(3, Math.round(Math.min(C, R) * 0.2))
      for (let y = hz - rad; y < hz; y++) {
        const fromBase = hz - y
        if (fromBase < rad * 0.5 && fromBase % 3 === 1) continue
        const half = Math.sqrt(Math.max(0, rad * rad - (y - hz) * (y - hz)))
        for (let x = Math.ceil(cx - half); x < cx + half; x++) cellAt(cv, x, y, mix(sun, lineC, (hz - y) / (rad * 2.2) < 0.25 ? 0.35 : 0))
      }
      // Floor lines run toward the viewer; one line spacing per loop, so it loops cleanly.
      const depth = R - hz
      const n = 6
      for (let k = 0; k <= n; k++) {
        const d = (k + t) / n
        const y = hz + Math.round(depth * d * d)
        if (y >= R) continue
        for (let x = 0; x < C; x++) cellAt(cv, x, y, lineC)
      }
      for (let j = -6; j <= 6; j++) line(cv, cx + j * 1.2, hz, cx + j * C * 0.16, R - 1, lineC)
      for (let x = 0; x < C; x++) cellAt(cv, x, hz, lineC)
      return
    }
    case "sunset": {
      const bands = colorsFor(fx, "sunset")
      const hz = Math.floor(R * 0.66)
      for (let y = 0; y < hz; y++) {
        const c = bands[Math.min(bands.length - 1, Math.floor((y / hz) * bands.length))]
        for (let x = 0; x < C; x++) cellAt(cv, x, y, c)
      }
      const sea = mix(bands[0], [0, 0, 0], 0.3)
      for (let y = hz; y < R; y++) for (let x = 0; x < C; x++) cellAt(cv, x, y, sea)
      const sun = bands[bands.length - 1]
      const cx = C / 2
      const rad = Math.max(3, Math.round(Math.min(C, R) * 0.18))
      for (let y = hz - rad; y < hz; y++) {
        const half = Math.sqrt(Math.max(0, rad * rad - (y - hz) * (y - hz)))
        for (let x = Math.ceil(cx - half); x < cx + half; x++) cellAt(cv, x, y, mix(sun, [255, 240, 200], 0.3))
      }
      // Glints on the water drift sideways and wrap, one width per loop.
      const shine = mix(sun, sea, 0.35)
      for (let y = hz + 1; y < R; y += 2) {
        const width = Math.max(2, Math.round(rad * 1.6 * (1 - (y - hz) / (R - hz + 1))))
        for (let k = 0; k < 3; k++) {
          const start = Math.floor((noise(y, k, 5) + t * (k % 2 ? 1 : -1) + 2) * C) % C
          const len = Math.max(1, Math.round(width / 3))
          if (Math.abs(start - cx) > width) continue
          for (let x = start; x < start + len; x++) cellAt(cv, x, y, shine)
        }
      }
      return
    }
    case "rays": {
      const pal = colorsFor(fx, "rays")
      const a = pal[0]
      const b = pal[1] ?? mix(a, base[0] + base[1] + base[2] > 384 ? [255, 255, 255] : [0, 0, 0], 0.45)
      const cx = C / 2
      const cy = R * 0.45
      const wedges = 14
      for (let y = 0; y < R; y++) {
        for (let x = 0; x < C; x++) {
          const ang = (Math.atan2(y + 0.5 - cy, x + 0.5 - cx) / (Math.PI * 2) + 1) % 1
          // The pattern repeats every 2 wedges, so turning by 2 wedges per loop loops cleanly.
          const k = Math.floor(ang * wedges + t * 2) % 2
          cellAt(cv, x, y, k === 0 ? a : b)
        }
      }
      return
    }
    default:
      return
  }
}

// ----- particles (in front of the art) -----

const HEART = [0b01010, 0b11111, 0b11111, 0b01110, 0b00100]

export function paintParticles(cv: Canvas, fx: FxSettings, t: number, frame: number) {
  if (fx.particles === "none") return
  const C = cols(cv)
  const R = rows(cv)
  const area = C * R
  const TAU = Math.PI * 2
  const wrap = (v: number, m: number) => ((Math.round(v) % m) + m) % m
  switch (fx.particles) {
    case "snow": {
      const pal = colorsFor(fx, "snow")
      const n = Math.min(70, Math.max(12, Math.round(area / 45)))
      for (let i = 0; i < n; i++) {
        const k = 1 + (i % 2)
        const y = wrap(noise(i, 12) * R + t * R * k, R)
        const x = wrap(noise(i, 11) * C + Math.sin(TAU * (t * k + noise(i, 13))) * 1.5, C)
        cellAt(cv, x, y, pal[i % pal.length])
      }
      return
    }
    case "confetti": {
      const pal = colorsFor(fx, "confetti")
      const n = Math.min(60, Math.max(12, Math.round(area / 50)))
      for (let i = 0; i < n; i++) {
        const k = 1 + (i % 3 === 0 ? 1 : 0)
        const y = wrap(noise(i, 22) * R + t * R * k, R)
        const x = wrap(noise(i, 21) * C + Math.sin(TAU * (t * 2 + noise(i, 23))) * 2, C)
        const c = pal[i % pal.length]
        cellAt(cv, x, y, c)
        // Pieces flutter: tall on one frame, wide on the next.
        if ((frame + i) % 2 === 0) cellAt(cv, x, y + 1, c)
        else cellAt(cv, x + 1, y, c)
      }
      return
    }
    case "embers": {
      const pal = colorsFor(fx, "embers")
      const n = Math.min(60, Math.max(10, Math.round(area / 55)))
      for (let i = 0; i < n; i++) {
        const k = 1 + (i % 2)
        const y = wrap(noise(i, 32) * R - t * R * k, R)
        const x = wrap(noise(i, 31) * C + Math.sin(TAU * (t * 2 + noise(i, 33))) * 1, C)
        if (noise(i, frame, 34) < 0.15) continue
        cellAt(cv, x, y, pal[(i + frame) % pal.length])
      }
      return
    }
    case "hearts": {
      const pal = colorsFor(fx, "hearts")
      const n = Math.min(12, Math.max(4, Math.round(area / 400)))
      for (let i = 0; i < n; i++) {
        const y = wrap(noise(i, 42) * (R + 6) - t * (R + 6), R + 6) - 5
        const x = Math.round(noise(i, 41) * (C - 5) + Math.sin(TAU * (t + noise(i, 43))) * 1.5)
        const c = pal[i % pal.length]
        HEART.forEach((bits, row) => {
          for (let col = 0; col < 5; col++) if (bits & (1 << (4 - col))) cellAt(cv, x + col, y + row, c)
        })
      }
      return
    }
    case "sparkles": {
      const pal = colorsFor(fx, "sparkles")
      const n = Math.min(40, Math.max(8, Math.round(area / 90)))
      for (let i = 0; i < n; i++) {
        const x = Math.floor(noise(i, 51) * C)
        const y = Math.floor(noise(i, 52) * R)
        const life = (t * (1 + (i % 2)) + noise(i, 53)) % 1
        const c = pal[i % pal.length]
        if (life < 0.12) cellAt(cv, x, y, c)
        else if (life < 0.26) {
          cellAt(cv, x, y, c)
          for (const [dx, dy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ])
            cellAt(cv, x + dx, y + dy, c)
        } else if (life < 0.36) {
          cellAt(cv, x, y, [255, 255, 255])
          for (const [dx, dy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
            [2, 0],
            [-2, 0],
            [0, 2],
            [0, -2],
          ])
            cellAt(cv, x + dx, y + dy, Math.abs(dx) + Math.abs(dy) === 2 ? mix(c, [0, 0, 0], 0.15) : c)
        }
      }
      return
    }
    default:
      return
  }
}

/** Darken every other band of rows, like an old screen. Clear pixels stay clear. */
export function paintScanlines(cv: Canvas) {
  const band = Math.max(1, Math.floor(cv.cell / 4))
  for (let y = 0; y < cv.h; y++) {
    if (Math.floor(y / band) % 2 === 0) continue
    let i = y * cv.w * 4
    for (let x = 0; x < cv.w; x++, i += 4) {
      if (cv.rgba[i + 3] === 0) continue
      cv.rgba[i] = Math.round(cv.rgba[i] * 0.72)
      cv.rgba[i + 1] = Math.round(cv.rgba[i + 1] * 0.72)
      cv.rgba[i + 2] = Math.round(cv.rgba[i + 2] * 0.72)
    }
  }
}

/** The art's outline grown by `r` pixels in every direction, as a one-color sprite. */
export function silhouette(sprite: RgbaSprite, r: number, color: Rgb): RgbaSprite {
  const w = sprite.w + 2 * r
  const h = sprite.h + 2 * r
  const out = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let on = false
      for (let dy = -r; dy <= r && !on; dy++) {
        for (let dx = -r; dx <= r && !on; dx++) {
          const sx = x - r + dx
          const sy = y - r + dy
          if (sx < 0 || sy < 0 || sx >= sprite.w || sy >= sprite.h) continue
          if (sprite.rgba[(sy * sprite.w + sx) * 4 + 3] >= 128) on = true
        }
      }
      if (!on) continue
      const i = (y * w + x) * 4
      out[i] = color[0]
      out[i + 1] = color[1]
      out[i + 2] = color[2]
      out[i + 3] = 255
    }
  }
  return { w, h, rgba: out }
}

/** Teleport: how much of the art shows at `t`. It beams in, holds, then beams out. */
export function revealAt(t: number): number {
  if (t < 0.22) return t / 0.22
  if (t < 0.72) return 1
  if (t < 0.94) return 1 - (t - 0.72) / 0.22
  return 0
}
