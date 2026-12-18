/**
 * GIF89a encoder for pixel art, with no dependency, so the lockfile stays untouched.
 *
 * Small files without losing a pixel:
 * - Repeated frames are merged into one longer frame (a hold costs a few bytes).
 * - On an opaque background each frame stores only the box that changed, and pixels
 *   that match the frame before are written as "see through", which compresses well.
 * - On a transparent background each frame stores only the box around the art.
 * - Colors are exact. Normie art has a handful of colors, far under the GIF limit of 256.
 */

export interface GifFrame {
  w: number
  h: number
  rgba: Uint8Array
  delayCs: number
}

export interface EncodeOptions {
  /** 0 repeats forever. */
  loop?: number
  /** Off writes every frame full size. Only the tests turn it off, to measure the saving. */
  optimize?: boolean
}

const TRANSPARENT_AT = 128

// One table slot per (prefix code, next index) pair. Reused across calls; 2 MB.
let lzwTable: Int16Array | null = null

function lzw(indices: Uint8Array, minCodeSize: number): number[] {
  const clear = 1 << minCodeSize
  const eoi = clear + 1
  let codeSize = minCodeSize + 1
  let next = eoi + 1
  const table = (lzwTable ??= new Int16Array(4096 * 256))
  table.fill(-1)

  const bytes: number[] = []
  let acc = 0
  let nbits = 0
  // `codeSize` is read when a code is written, so a bump applies to the next code.
  // A table clear is written at the old width, then the width shrinks. Browsers expect that.
  const emit = (code: number) => {
    acc |= code << nbits
    nbits += codeSize
    while (nbits >= 8) {
      bytes.push(acc & 255)
      acc >>>= 8
      nbits -= 8
    }
  }

  emit(clear)
  if (indices.length === 0) {
    emit(eoi)
    if (nbits > 0) bytes.push(acc & 255)
    return bytes
  }

  let cur = indices[0]
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i]
    const slot = (cur << 8) | k
    const found = table[slot]
    if (found >= 0) {
      cur = found
      continue
    }
    emit(cur)
    if (next < 4096) {
      table[slot] = next
      if (next === 1 << codeSize && codeSize < 12) codeSize++
      next++
    } else {
      emit(clear)
      table.fill(-1)
      codeSize = minCodeSize + 1
      next = eoi + 1
    }
    cur = k
  }
  emit(cur)
  emit(eoi)
  if (nbits > 0) bytes.push(acc & 255)
  return bytes
}

function subBlocks(bytes: number[]): Uint8Array {
  const out: number[] = []
  for (let i = 0; i < bytes.length; i += 255) {
    const n = Math.min(255, bytes.length - i)
    out.push(n)
    for (let j = 0; j < n; j++) out.push(bytes[i + j])
  }
  out.push(0)
  return Uint8Array.from(out)
}

function tableBits(count: number): number {
  let bits = 2
  while (1 << bits < count) bits++
  return bits
}

interface Palette {
  /** Index 0 is reserved for "see through" when `transparentIndex` is 0. */
  table: Uint8Array
  bits: number
  transparentIndex: number | null
  lookup: (r: number, g: number, b: number) => number
}

function buildPalette(frames: GifFrame[], reserveClear: boolean): Palette & { hasClearPixels: boolean } {
  let hasClearPixels = false
  const counts = new Map<number, number>()
  for (const frame of frames) {
    const px = frame.rgba
    // Art comes in runs of one color, so count a run at a time.
    let runKey = -1
    let run = 0
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < TRANSPARENT_AT) {
        hasClearPixels = true
        continue
      }
      const key = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2]
      if (key === runKey) {
        run++
        continue
      }
      if (run > 0) counts.set(runKey, (counts.get(runKey) ?? 0) + run)
      runKey = key
      run = 1
    }
    if (run > 0) counts.set(runKey, (counts.get(runKey) ?? 0) + run)
  }
  const clear = reserveClear || hasClearPixels
  const room = clear ? 255 : 256
  // Most-used colors win if a frame somehow has more than fit; the rest map to the nearest.
  const keys = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, room)
    .map(([key]) => key)
  const index = new Map<number, number>()
  keys.forEach((key, i) => index.set(key, clear ? i + 1 : i))

  const memo = new Map<number, number>()
  const lookup = (r: number, g: number, b: number): number => {
    const key = (r << 16) | (g << 8) | b
    const hit = index.get(key) ?? memo.get(key)
    if (hit !== undefined) return hit
    let best = clear ? 1 : 0
    let bestD = Number.POSITIVE_INFINITY
    for (const [k, idx] of index) {
      const dr = r - ((k >> 16) & 255)
      const dg = g - ((k >> 8) & 255)
      const db = b - (k & 255)
      const d = dr * dr + dg * dg + db * db
      if (d < bestD) {
        bestD = d
        best = idx
      }
    }
    memo.set(key, best)
    return best
  }

  const bits = tableBits(Math.max(index.size + (clear ? 1 : 0), 2))
  const table = new Uint8Array((1 << bits) * 3)
  for (const [key, idx] of index) {
    table[idx * 3] = (key >> 16) & 255
    table[idx * 3 + 1] = (key >> 8) & 255
    table[idx * 3 + 2] = key & 255
  }
  return { table, bits, transparentIndex: clear ? 0 : null, lookup, hasClearPixels }
}

function sameFrame(a: GifFrame, b: GifFrame): boolean {
  const x = a.rgba
  const y = b.rgba
  for (let i = 0; i < x.length; i += 4) {
    const clearA = x[i + 3] < TRANSPARENT_AT
    const clearB = y[i + 3] < TRANSPARENT_AT
    if (clearA !== clearB) return false
    if (!clearA && (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2])) return false
  }
  return true
}

/** Merge runs of identical frames, adding their delays together. */
export function mergeRepeats(frames: GifFrame[]): GifFrame[] {
  const out: GifFrame[] = []
  for (const frame of frames) {
    const last = out[out.length - 1]
    if (last && last.delayCs + frame.delayCs <= 65535 && sameFrame(last, frame)) {
      out[out.length - 1] = { ...last, delayCs: last.delayCs + frame.delayCs }
    } else {
      out.push(frame)
    }
  }
  return out
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Box around the pixels that matter. With `prev`, the pixels that changed since the frame
 * before; without it, the pixels that are not see-through.
 */
function boundsOf(px: Uint8Array, w: number, h: number, prev: Uint8Array | null, clearIdx: number): Rect | null {
  let x0 = w
  let y0 = h
  let x1 = -1
  let y1 = -1
  for (let y = 0, p = 0; y < h; y++) {
    for (let x = 0; x < w; x++, p++) {
      if (prev ? px[p] === prev[p] : px[p] === clearIdx) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      y1 = y
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/** Copy a box out of a frame. With `prev`, pixels that did not change become see-through. */
function cut(px: Uint8Array, w: number, r: Rect, prev: Uint8Array | null, clearIdx: number): Uint8Array {
  const out = new Uint8Array(r.w * r.h)
  let o = 0
  for (let y = r.y; y < r.y + r.h; y++) {
    let p = y * w + r.x
    for (let x = 0; x < r.w; x++, p++) out[o++] = prev && px[p] === prev[p] ? clearIdx : px[p]
  }
  return out
}

function le16(n: number): [number, number] {
  return [n & 255, (n >> 8) & 255]
}

/** Encode frames as an animated GIF89a. All frames must share one size. */
export function encodeGif(input: GifFrame[], options: EncodeOptions | number = {}): Uint8Array {
  const opts: EncodeOptions = typeof options === "number" ? { loop: options } : options
  const optimize = opts.optimize !== false
  if (input.length === 0) throw new Error("GIF needs a frame")
  const w = input[0].w
  const h = input[0].h
  if (w < 1 || h < 1 || w > 65535 || h > 65535) throw new Error("GIF size is out of range")
  for (const frame of input) {
    if (frame.w !== w || frame.h !== h) throw new Error("GIF frames must share a size")
    if (frame.rgba.length !== w * h * 4) throw new Error("GIF frame buffer has the wrong length")
  }

  const frames = optimize ? mergeRepeats(input) : input
  const palette = buildPalette(frames, optimize && frames.length > 1)
  const clearIdx = palette.transparentIndex
  const hasClearPixels = palette.hasClearPixels

  const indexed = frames.map((frame) => {
    const out = new Uint8Array(w * h)
    const px = frame.rgba
    // Art comes in runs of one color, so remember the last lookup.
    let lastKey = -1
    let lastIdx = 0
    for (let p = 0, o = 0; p < w * h; p++, o += 4) {
      if (px[o + 3] < TRANSPARENT_AT) {
        out[p] = clearIdx ?? 0
        continue
      }
      const key = (px[o] << 16) | (px[o + 1] << 8) | px[o + 2]
      if (key !== lastKey) {
        lastKey = key
        lastIdx = palette.lookup(px[o], px[o + 1], px[o + 2])
      }
      out[p] = lastIdx
    }
    return out
  })

  const parts: Uint8Array[] = []
  const push = (bytes: number[]) => parts.push(Uint8Array.from(bytes))
  push([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, ...le16(w), ...le16(h), 0x80 | ((palette.bits - 1) << 4) | (palette.bits - 1), clearIdx ?? 0, 0])
  parts.push(palette.table)
  if (frames.length > 1) {
    const loop = Math.max(0, Math.min(65535, opts.loop ?? 0))
    push([0x21, 0xff, 0x0b, ..."NETSCAPE2.0".split("").map((c) => c.charCodeAt(0)), 0x03, 0x01, ...le16(loop), 0x00])
  }

  const minCodeSize = Math.max(2, palette.bits)
  const full: Rect = { x: 0, y: 0, w, h }
  indexed.forEach((pixels, i) => {
    let rect = full
    let data: Uint8Array = pixels
    // 1: keep this frame under the next one. 2: clear its box before the next one.
    let disposal = hasClearPixels ? 2 : 1
    if (optimize && hasClearPixels && clearIdx !== null) {
      rect = boundsOf(pixels, w, h, null, clearIdx) ?? { x: 0, y: 0, w: 1, h: 1 }
      data = cut(pixels, w, rect, null, clearIdx)
    } else if (optimize && i > 0 && clearIdx !== null) {
      const prev = indexed[i - 1]
      rect = boundsOf(pixels, w, h, prev, clearIdx) ?? { x: 0, y: 0, w: 1, h: 1 }
      data = cut(pixels, w, rect, prev, clearIdx)
    } else if (!optimize) {
      disposal = hasClearPixels ? 2 : 0
    }
    const delay = Math.max(2, Math.min(65535, Math.round(frames[i].delayCs)))
    const flags = (disposal << 2) | (clearIdx !== null ? 1 : 0)
    push([0x21, 0xf9, 0x04, flags, ...le16(delay), clearIdx ?? 0, 0x00])
    push([0x2c, ...le16(rect.x), ...le16(rect.y), ...le16(rect.w), ...le16(rect.h), 0x00])
    parts.push(Uint8Array.from([minCodeSize]))
    parts.push(subBlocks(lzw(data, minCodeSize)))
  })
  parts.push(Uint8Array.from([0x3b]))

  let total = 0
  for (const p of parts) total += p.byteLength
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.byteLength
  }
  return out
}
