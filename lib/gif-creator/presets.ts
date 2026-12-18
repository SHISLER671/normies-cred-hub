import {
  cleanExtras,
  cleanPalette,
  COLORS,
  type FxSettings,
  NO_FX,
  PARTICLES,
  SCENES,
  toHex,
} from "@/lib/gif-creator/effects"

/**
 * GIF Creator options. Every preset has its own frame count so motion is smooth,
 * and the encoder merges repeated frames, so a hold costs almost nothing in the file.
 */

export const PRESETS = [
  { id: "bounce", label: "Bounce", frames: 16 },
  { id: "float", label: "Float", frames: 20 },
  { id: "sway", label: "Sway", frames: 16 },
  { id: "pulse", label: "Pulse", frames: 12 },
  { id: "turn", label: "Turn", frames: 20 },
  { id: "spin", label: "Spin", frames: 16 },
  { id: "glitch", label: "Glitch", frames: 12 },
  { id: "flip", label: "Face-to-Skin Flip", frames: 24 },
  { id: "still", label: "Still", frames: 1 },
] as const

export type PresetId = (typeof PRESETS)[number]["id"]

export function presetFrames(id: PresetId): number {
  return PRESETS.find((p) => p.id === id)?.frames ?? 16
}

/** Milliseconds per animation frame. GIF delays are whole hundredths of a second. */
export const SPEEDS = [
  { id: "slow", label: "Slow", delayCs: 9 },
  { id: "normal", label: "Normal", delayCs: 6 },
  { id: "fast", label: "Fast", delayCs: 4 },
] as const

export type SpeedId = (typeof SPEEDS)[number]["id"]

export const MODES = [
  { id: "face", label: "Original face" },
  { id: "skin", label: "Arena skin" },
  { id: "both", label: "Both" },
] as const

export type ModeId = (typeof MODES)[number]["id"]

export const LAYOUTS = [
  { id: "beside", label: "Side by side" },
  { id: "swap", label: "One after the other" },
] as const

export type LayoutId = (typeof LAYOUTS)[number]["id"]

/** Output size: how many screen pixels each Normie pixel becomes. */
export const SIZES = [
  { id: "s", label: "Small", scale: 4 },
  { id: "m", label: "Medium", scale: 8 },
  { id: "l", label: "Large", scale: 12 },
] as const

export type SizeId = (typeof SIZES)[number]["id"]

export const FRAMES = [
  { id: "fit", label: "Fit the art" },
  { id: "square", label: "Square" },
] as const

export type FrameShapeId = (typeof FRAMES)[number]["id"]

export const BACKGROUNDS = [
  { id: "transparent", label: "Transparent", rgba: [0, 0, 0, 0] },
  { id: "ink", label: "Ink", rgba: [14, 14, 16, 255] },
  { id: "paper", label: "Paper", rgba: [227, 229, 228, 255] },
  { id: "violet", label: "Violet", rgba: [46, 26, 71, 255] },
  { id: "gold", label: "Gold", rgba: [196, 163, 90, 255] },
  { id: "moss", label: "Moss", rgba: [36, 112, 58, 255] },
  { id: "red", label: "Red", rgba: [196, 92, 74, 255] },
] as const

export type BackgroundId = (typeof BACKGROUNDS)[number]["id"]

export function delayCs(speed: SpeedId): number {
  return SPEEDS.find((s) => s.id === speed)?.delayCs ?? 6
}

export function sizeScale(size: SizeId): number {
  return SIZES.find((s) => s.id === size)?.scale ?? 8
}

export function backgroundRgba(id: BackgroundId): readonly [number, number, number, number] {
  const row = BACKGROUNDS.find((b) => b.id === id)
  return row ? row.rgba : BACKGROUNDS[1].rgba
}

/** Settings that a share link carries. Unknown values fall back to the default, never to an error. */
export interface GifSettings {
  mode: ModeId
  layout: LayoutId
  preset: PresetId
  speed: SpeedId
  size: SizeId
  shape: FrameShapeId
  background: BackgroundId
  fx: FxSettings
}

export const DEFAULT_SETTINGS: GifSettings = {
  mode: "both",
  layout: "beside",
  preset: "bounce",
  speed: "normal",
  size: "m",
  shape: "fit",
  background: "ink",
  fx: NO_FX,
}

function pick<T extends { id: string }>(rows: readonly T[], raw: string | null | undefined, fallback: T["id"]): T["id"] {
  const hit = rows.find((r) => r.id === raw)
  return hit ? hit.id : fallback
}

export function settingsFromParams(get: (key: string) => string | null | undefined): GifSettings {
  const d = DEFAULT_SETTINGS
  return {
    mode: pick(MODES, get("art"), d.mode) as ModeId,
    layout: pick(LAYOUTS, get("layout"), d.layout) as LayoutId,
    preset: pick(PRESETS, get("anim"), d.preset) as PresetId,
    speed: pick(SPEEDS, get("speed"), d.speed) as SpeedId,
    size: pick(SIZES, get("size"), d.size) as SizeId,
    shape: pick(FRAMES, get("shape"), d.shape) as FrameShapeId,
    background: pick(BACKGROUNDS, get("bg"), d.background) as BackgroundId,
    fx: {
      scene: pick(SCENES, get("scene"), "none") as FxSettings["scene"],
      particles: pick(PARTICLES, get("fx"), "none") as FxSettings["particles"],
      color: pick(COLORS, get("color"), "none") as FxSettings["color"],
      extras: cleanExtras((get("x") ?? "").split(".")),
      palette: cleanPalette((get("pal") ?? "").split("-").filter(Boolean)),
    },
  }
}

/** Query string for a share link. Only values that differ from the default are written. */
export function settingsToQuery(id: number, s: GifSettings, caption: string): string {
  const q = new URLSearchParams()
  q.set("id", String(id))
  const d = DEFAULT_SETTINGS
  if (s.mode !== d.mode) q.set("art", s.mode)
  if (s.layout !== d.layout) q.set("layout", s.layout)
  if (s.preset !== d.preset) q.set("anim", s.preset)
  if (s.speed !== d.speed) q.set("speed", s.speed)
  if (s.size !== d.size) q.set("size", s.size)
  if (s.shape !== d.shape) q.set("shape", s.shape)
  if (s.background !== d.background) q.set("bg", s.background)
  if (s.fx.scene !== "none") q.set("scene", s.fx.scene)
  if (s.fx.particles !== "none") q.set("fx", s.fx.particles)
  if (s.fx.color !== "none") q.set("color", s.fx.color)
  if (s.fx.extras.length > 0) q.set("x", s.fx.extras.join("."))
  if (s.fx.palette.length > 0) q.set("pal", s.fx.palette.map(toHex).join("-"))
  if (caption) q.set("text", caption)
  return q.toString()
}
