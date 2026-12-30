/**
 * Raster the on-chain face SVG into a 40x40 sprite.
 * Official faces are a background rect plus 1px path runs (`M x y h w v h h -w z`),
 * which stays crisp if we plot the pixels instead of asking the browser to scale a 1000px SVG.
 */

import type { RgbaSprite } from "@/lib/gif-creator/types"

const RUN = /M(-?\d+)[ ,](-?\d+)h(-?\d+)v(-?\d+)h(-?\d+)z/g

export function svgIsSafe(svg: string): boolean {
  return svg.length > 0 && svg.length <= 100_000 && !/<script|foreignObject|<!ENTITY|javascript:/i.test(svg)
}

function hexColor(hex: string): [number, number, number] | null {
  const h = hex.slice(1)
  if (h.length === 3) {
    return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)]
  }
  if (h.length === 6) {
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
  }
  return null
}

function paint(buf: Uint8Array, x: number, y: number, w: number, h: number, rgb: [number, number, number]) {
  for (let yy = y; yy < y + h; yy++) {
    if (yy < 0 || yy >= 40) continue
    for (let xx = x; xx < x + w; xx++) {
      if (xx < 0 || xx >= 40) continue
      const i = (yy * 40 + xx) * 4
      buf[i] = rgb[0]
      buf[i + 1] = rgb[1]
      buf[i + 2] = rgb[2]
      buf[i + 3] = 255
    }
  }
}

/** The 40x40 face, or null when the SVG is not the official pixel plot (caller may fall back). */
export function rasterizeNormieSvg(svg: string): RgbaSprite | null {
  if (!svgIsSafe(svg)) return null
  if (!/viewBox="0 0 40 40"/.test(svg)) return null
  const rect = svg.match(/<rect\b[^>]*\bfill="(#[0-9a-fA-F]{3,6})"[^>]*>/)
  const bg = rect ? hexColor(rect[1]) : null
  if (!bg) return null
  const buf = new Uint8Array(40 * 40 * 4)
  paint(buf, 0, 0, 40, 40, bg)

  const tags = svg.match(/<path\b[^>]*>/g) ?? []
  for (const tag of tags) {
    const fill = tag.match(/\bfill="(#[0-9a-fA-F]{3,6})"/)
    const d = tag.match(/\bd="([^"]*)"/)
    if (!fill || !d) return null
    const rgb = hexColor(fill[1])
    if (!rgb) return null
    const path = d[1]
    RUN.lastIndex = 0
    let covered = 0
    let m: RegExpExecArray | null
    let runs = 0
    while ((m = RUN.exec(path))) {
      covered += m[0].length
      runs++
      const x = Number(m[1])
      const y = Number(m[2])
      const w = Number(m[3])
      const h = Number(m[4])
      const back = Number(m[5])
      if (h <= 0 || w === 0 || back !== -w) return null
      paint(buf, x, y, Math.abs(w), h, rgb)
    }
    if (runs === 0 || covered !== path.length) return null
  }
  return { w: 40, h: 40, rgba: buf }
}
