export const GIF_SCALE = 8
export const FRAME_COUNT = 8

export const PRESETS = [
  { id: "bounce", label: "Bounce" },
  { id: "flip", label: "Face-to-Skin Flip" },
  { id: "wobble", label: "Nod / Wobble" },
  { id: "pulse", label: "Pulse" },
  { id: "glitch", label: "Glitch" },
  { id: "spin", label: "Spin / Flip" },
] as const

export type PresetId = (typeof PRESETS)[number]["id"]

export const SPEEDS = [
  { id: "slow", label: "Slow", delayCs: 16 },
  { id: "normal", label: "Normal", delayCs: 10 },
  { id: "fast", label: "Fast", delayCs: 6 },
] as const

export type SpeedId = (typeof SPEEDS)[number]["id"]

export const MODES = [
  { id: "face", label: "Original Face" },
  { id: "skin", label: "Arena Skin" },
  { id: "both", label: "Both" },
] as const

export type ModeId = (typeof MODES)[number]["id"]

export const LAYOUTS = [
  { id: "beside", label: "Side by side" },
  { id: "swap", label: "Swap" },
] as const

export type LayoutId = (typeof LAYOUTS)[number]["id"]

export const BACKGROUNDS = [
  { id: "transparent", label: "Transparent", rgba: [0, 0, 0, 0] },
  { id: "dark", label: "Dark", rgba: [26, 27, 28, 255] },
  { id: "light", label: "Light", rgba: [227, 229, 228, 255] },
  { id: "slate", label: "Slate", rgba: [36, 48, 68, 255] },
  { id: "moss", label: "Moss", rgba: [47, 74, 60, 255] },
  { id: "sand", label: "Sand", rgba: [230, 211, 177, 255] },
  { id: "cyan", label: "Cyan", rgba: [14, 116, 144, 255] },
] as const

export type BackgroundId = (typeof BACKGROUNDS)[number]["id"]

export function delayCs(speed: SpeedId): number {
  return SPEEDS.find((s) => s.id === speed)?.delayCs ?? 10
}

export function backgroundRgba(id: BackgroundId): readonly [number, number, number, number] {
  const row = BACKGROUNDS.find((b) => b.id === id)
  return row ? row.rgba : BACKGROUNDS[1].rgba
}
