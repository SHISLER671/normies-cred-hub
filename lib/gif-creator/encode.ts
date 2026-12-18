/**
 * GIF89a encoder for full-frame pixel art. No dependency: the lockfile stays untouched.
 * One global palette, one transparent index when any pixel is clear, loop forever.
 */

export interface GifFrame {
  w: number
  h: number
  rgba: Uint8Array
  delayCs: number
}

const TRANSPARENT_AT = 128

function lzw(indices: Uint8Array, minCodeSize: number): number[] {
  const clear = 1 << minCodeSize
  const eoi = clear + 1
  let codeSize = minCodeSize + 1
  let next = eoi + 1
  const dict = new Map<number, number>()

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
    const key = cur * 256 + k
    const found = dict.get(key)
    if (found !== undefined) {
      cur = found
      continue
    }
    emit(cur)
    if (next < 4096) {
      dict.set(key, next)
      if (next === 1 << codeSize && codeSize < 12) codeSize++
      next++
    } else {
      emit(clear)
      dict.clear()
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

interface Indexed {
  w: number
  h: number
  indices: Uint8Array[]
  delays: number[]
  palette: Uint8Array
  colorCount: number
  bits: number
  transparentIndex: number | null
}

function indexFrames(frames: GifFrame[]): Indexed {
  if (frames.length === 0) throw new Error("GIF needs a frame")
  const w = frames[0].w
  const h = frames[0].h
  let transparent = false
  const order: number[] = []
  const seen = new Map<number, number>()

  const consider = (r: number, g: number, b: number, a: number) => {
    if (a < TRANSPARENT_AT) {
      transparent = true
      return
    }
    const key = (r << 16) | (g << 8) | b
    if (!seen.has(key)) {
      seen.set(key, seen.size)
      order.push(key)
    }
  }

  for (const frame of frames) {
    if (frame.w !== w || frame.h !== h) throw new Error("GIF frames must share a size")
    if (frame.rgba.length !== w * h * 4) throw new Error("GIF frame buffer has the wrong length")
    for (let i = 0; i < frame.rgba.length; i += 4) consider(frame.rgba[i], frame.rgba[i + 1], frame.rgba[i + 2], frame.rgba[i + 3])
  }

  let keys = order
  if (keys.length > (transparent ? 255 : 256)) {
    const counts = new Map<number, number>()
    for (const frame of frames) {
      for (let i = 0; i < frame.rgba.length; i += 4) {
        if (frame.rgba[i + 3] < TRANSPARENT_AT) continue
        const key = (frame.rgba[i] << 16) | (frame.rgba[i + 1] << 8) | frame.rgba[i + 2]
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
    }
    keys = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, transparent ? 255 : 256)
      .map(([key]) => key)
  }

  const paletteIndex = new Map<number, number>()
  const limit = transparent ? 255 : 256
  keys.slice(0, limit).forEach((key, i) => paletteIndex.set(key, transparent ? i + 1 : i))
  const nearest = (r: number, g: number, b: number): number => {
    const key = (r << 16) | (g << 8) | b
    const exact = paletteIndex.get(key)
    if (exact !== undefined) return exact
    let best = transparent ? 1 : 0
    let bestD = Number.POSITIVE_INFINITY
    for (const [k, idx] of paletteIndex) {
      const dr = r - ((k >> 16) & 255)
      const dg = g - ((k >> 8) & 255)
      const db = b - (k & 255)
      const d = dr * dr + dg * dg + db * db
      if (d < bestD) {
        bestD = d
        best = idx
      }
    }
    return best
  }

  const colorCount = (transparent ? 1 : 0) + paletteIndex.size
  const bits = tableBits(Math.max(colorCount, 1))
  const tableSize = 1 << bits
  const palette = new Uint8Array(tableSize * 3)
  for (const [key, idx] of paletteIndex) {
    palette[idx * 3] = (key >> 16) & 255
    palette[idx * 3 + 1] = (key >> 8) & 255
    palette[idx * 3 + 2] = key & 255
  }

  const indices = frames.map((frame) => {
    const out = new Uint8Array(w * h)
    for (let p = 0; p < w * h; p++) {
      const o = p * 4
      const a = frame.rgba[o + 3]
      out[p] = a < TRANSPARENT_AT ? 0 : nearest(frame.rgba[o], frame.rgba[o + 1], frame.rgba[o + 2])
    }
    return out
  })

  return {
    w,
    h,
    indices,
    delays: frames.map((f) => Math.max(2, Math.min(65535, Math.round(f.delayCs)))),
    palette,
    colorCount,
    bits,
    transparentIndex: transparent ? 0 : null,
  }
}

function pushBytes(parts: Uint8Array[], bytes: number[]) {
  parts.push(Uint8Array.from(bytes))
}

/** Encode full frames as an animated GIF89a. `loop` 0 repeats forever. */
export function encodeGif(frames: GifFrame[], loop = 0): Uint8Array {
  const indexed = indexFrames(frames)
  const parts: Uint8Array[] = []
  pushBytes(parts, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  const packed = 0x80 | ((indexed.bits - 1) << 4) | (indexed.bits - 1)
  pushBytes(parts, [
    indexed.w & 255,
    (indexed.w >> 8) & 255,
    indexed.h & 255,
    (indexed.h >> 8) & 255,
    packed,
    indexed.transparentIndex ?? 0,
    0,
  ])
  parts.push(indexed.palette)

  const loopCount = Math.max(0, Math.min(65535, loop))
  pushBytes(parts, [
    0x21,
    0xff,
    0x0b,
    ..."NETSCAPE2.0".split("").map((c) => c.charCodeAt(0)),
    0x03,
    0x01,
    loopCount & 255,
    (loopCount >> 8) & 255,
    0x00,
  ])

  indexed.indices.forEach((pixels, i) => {
    const delay = indexed.delays[i]
    const gce = indexed.transparentIndex === null ? 0x08 : 0x09
    pushBytes(parts, [0x21, 0xf9, 0x04, gce, delay & 255, (delay >> 8) & 255, indexed.transparentIndex ?? 0, 0x00])
    pushBytes(parts, [0x2c, 0x00, 0x00, 0x00, 0x00, indexed.w & 255, (indexed.w >> 8) & 255, indexed.h & 255, (indexed.h >> 8) & 255, 0x00])
    const minCodeSize = Math.max(2, indexed.bits)
    parts.push(Uint8Array.from([minCodeSize]))
    parts.push(subBlocks(lzw(pixels, minCodeSize)))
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
