import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { agentIdentityUrl, agentSearchUrl, publicAgentList, toPublicAgent } from "./agents"
import { COPY } from "./copy"
import { type ComposedFrame, type ComposeInput, composeFrames, flipShowsSkin, GLITCH_MAX } from "./compose"
import { encodeGif, type GifFrame, mergeRepeats } from "./encode"
import { DEFAULT_SETTINGS, PRESETS, presetFrames, settingsFromParams, settingsToQuery } from "./presets"
import { arenaSkinUrl, loadArenaSkinPng } from "./skin"
import { rasterizeNormieSvg } from "./svg-face"
import { parseAgentQuery, parseTokenId } from "./token"
import { lookupAgents } from "./lookup"
import type { RgbaSprite } from "./types"

const read = (path: string) => readFileSync(path, "utf8")

function solid(w: number, h: number, rgba: [number, number, number, number]): RgbaSprite {
  const buf = new Uint8Array(w * h * 4)
  for (let i = 0; i < w * h; i++) buf.set(rgba, i * 4)
  return { w, h, rgba: buf }
}

function at(sprite: { w: number; rgba: Uint8Array }, x: number, y: number): number[] {
  const i = (y * sprite.w + x) * 4
  return [sprite.rgba[i], sprite.rgba[i + 1], sprite.rgba[i + 2], sprite.rgba[i + 3]]
}

test("token ids are integers 0 through 9999", () => {
  assert.equal(parseTokenId("0"), 0)
  assert.equal(parseTokenId("7141"), 7141)
  assert.equal(parseTokenId(" 007 "), 7)
  assert.equal(parseTokenId("9999"), 9999)
  assert.equal(parseTokenId("7141 "), 7141)
  for (const bad of [null, undefined, "", "10000", "-1", "1.5", "1e2", "0x10", "Zulo", "  "]) {
    assert.equal(parseTokenId(bad), null, String(bad))
  }
})

test("agent search refuses wallets and open-proxy characters", () => {
  assert.equal(parseAgentQuery("Zulo"), "Zulo")
  assert.equal(parseAgentQuery("  Obvel  "), "Obvel")
  assert.equal(parseAgentQuery("0x" + "ab".repeat(20)), null)
  assert.equal(parseAgentQuery("a/b"), null)
  assert.equal(parseAgentQuery("a?b=1"), null)
  assert.equal(parseAgentQuery(""), null)
  assert.equal(agentSearchUrl("Zulo"), "https://api.normies.art/agents/search?q=Zulo&limit=20")
  assert.equal(agentSearchUrl("../admin"), null)
  assert.equal(agentIdentityUrl(7141), "https://api.normies.art/agents/identity/7141")
  assert.equal(agentIdentityUrl(10000), null)
  assert.equal(arenaSkinUrl(7141), "https://arena.normies.art/api/world/skin/png?id=7141")
  assert.equal(arenaSkinUrl(1.5), null)
  assert.equal(arenaSkinUrl(-1), null)
})

test("agent hits keep name, type, and token id only", () => {
  const wallet = "0x8a8035f056af830b7205c58c1dc037f826fc2b92"
  const list = publicAgentList({
    items: [
      { agentId: "55683", tokenId: "1051", name: "Obvel", type: "Human", registeredBy: wallet, txHash: "0xabc", price: 3 },
      { tokenId: "6851", name: "Obvel", type: "Alien", registeredBy: wallet },
      { tokenId: "1051", name: "Obvel", type: "Human" },
      { tokenId: "3", name: wallet },
    ],
    hasMore: true,
  })
  assert.deepEqual(list, [
    { tokenId: 1051, name: "Obvel", type: "Human" },
    { tokenId: 6851, name: "Obvel", type: "Alien" },
  ])
  assert.equal(JSON.stringify(list).includes(wallet), false)
  assert.equal(JSON.stringify(list).includes("price"), false)
  assert.equal(JSON.stringify(list).includes("registeredBy"), false)
  assert.equal(toPublicAgent({ tokenId: 7141, name: "Zulo", type: "Human" })?.name, "Zulo")
})

test("lookup returns the stripped list and drops upstream error text", async () => {
  const wallet = "0x" + "ab".repeat(20)
  const ok = await lookupAgents({ q: "Obvel" }, async () =>
    Response.json({
      items: [{ tokenId: "7141", name: "Zulo", type: "Human", registeredBy: wallet, price: 9 }],
      hasMore: false,
    }),
  )
  assert.equal(ok.ok, true)
  if (ok.ok) assert.deepEqual(ok.items, [{ tokenId: 7141, name: "Zulo", type: "Human" }])
  assert.equal(JSON.stringify(ok).includes(wallet), false)
  assert.equal(JSON.stringify(ok).includes("price"), false)

  const bad = await lookupAgents({ q: "Zulo" }, async () => new Response('{"price": 12, "error": "nope"}', { status: 500, headers: { "content-type": "application/json" } }))
  assert.deepEqual(bad, { ok: false, status: 502, error: "Could not look up that agent" })
  assert.equal(JSON.stringify(bad).includes("price"), false)
})

const PNG_1x1 = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"))

function fetchResponse(status: number, body: Uint8Array | string, contentType: string): typeof fetch {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body
  return async () =>
    new Response(status === 200 ? bytes : body, {
      status,
      headers: { "content-type": contentType, "content-length": String(bytes.byteLength) },
    })
}

test("arena skin proxy returns png bytes and never a price body", async () => {
  let called = false
  const refused = await loadArenaSkinPng(10000, async () => {
    called = true
    throw new Error("should not fetch")
  })
  assert.equal(called, false)
  assert.equal(refused.ok, false)
  if (!refused.ok) assert.equal(refused.status, 400)

  const png = await loadArenaSkinPng(7141, fetchResponse(200, PNG_1x1, "image/png"))
  assert.equal(png.ok, true)
  if (png.ok) assert.equal(png.bytes[0], 0x89)

  const missing = await loadArenaSkinPng(1, fetchResponse(404, "not found price: 4", "text/plain"))
  assert.equal(missing.ok, false)
  if (!missing.ok) assert.equal(missing.status, 404)
  assert.equal(JSON.stringify(missing).includes("price"), false)

  const priced = await loadArenaSkinPng(2, fetchResponse(200, '{"price": 8, "payout": 1}', "application/json"))
  assert.equal(priced.ok, false)
  if (!priced.ok) assert.equal(priced.status, 502)
  assert.equal(JSON.stringify(priced).includes("price"), false)
  assert.equal(JSON.stringify(priced).includes("payout"), false)
})

test("the face svg plots 40x40 pixels instead of scaling the 1000px preview", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 40 40" shape-rendering="crispEdges"><rect width="40" height="40" fill="#e3e5e4"/><path fill="#48494b" d="M16 1h6v1h-6z"/></svg>`
  const face = rasterizeNormieSvg(svg)
  assert.ok(face)
  if (!face) return
  assert.equal(face.w, 40)
  assert.equal(face.h, 40)
  assert.deepEqual(at(face, 0, 0), [227, 229, 228, 255])
  assert.deepEqual(at(face, 16, 1), [72, 73, 75, 255])
  assert.deepEqual(at(face, 21, 1), [72, 73, 75, 255])
  assert.deepEqual(at(face, 22, 1), [227, 229, 228, 255])
  assert.equal(rasterizeNormieSvg(svg.replace("viewBox", "data-view")), null)
  assert.equal(rasterizeNormieSvg(svg + "<script>alert(1)</script>"), null)
})

/** A sprite with a few distinct colors, so a blend or a dropped pixel would show. */
function patterned(w: number, h: number, seed = 1): RgbaSprite {
  const palette: Array<[number, number, number]> = [
    [72, 73, 75],
    [227, 229, 228],
    [196, 92, 74],
    [36, 112, 58],
  ]
  const buf = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const clear = (x + y * 3 + seed) % 11 === 0
      const c = palette[(x * 7 + y * 13 + seed) % palette.length]
      buf.set(clear ? [0, 0, 0, 0] : [c[0], c[1], c[2], 255], i)
    }
  }
  return { w, h, rgba: buf }
}

function colorCounts(rgba: Uint8Array): Map<string, number> {
  const out = new Map<string, number>()
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue
    const key = `${rgba[i]},${rgba[i + 1]},${rgba[i + 2]}`
    out.set(key, (out.get(key) ?? 0) + 1)
  }
  return out
}

const CLEAR = [0, 0, 0, 0] as const
const INK = [14, 14, 16, 255] as const

function base(over: Partial<ComposeInput> = {}): ComposeInput {
  return {
    face: patterned(40, 40),
    skin: patterned(40, 43, 5),
    mode: "face",
    layout: "beside",
    preset: "bounce",
    scale: 4,
    background: CLEAR,
    caption: "",
    ...over,
  }
}

test("every preset keeps one canvas size and never clips or blends a pixel", () => {
  const face = patterned(40, 40)
  const want = colorCounts(face.rgba)
  for (const preset of PRESETS.map((p) => p.id)) {
    if (preset === "turn" || preset === "flip") continue
    const frames = composeFrames(base({ preset, face, skin: null }))
    assert.equal(frames.length, presetFrames(preset), preset)
    for (const [n, f] of frames.entries()) {
      assert.equal(f.w, frames[0].w, `${preset} width ${n}`)
      assert.equal(f.h, frames[0].h, `${preset} height ${n}`)
      const got = colorCounts(f.rgba)
      // Pulse draws at a different block size; every other preset draws exact 4x4 blocks.
      const block: number = preset === "pulse" ? Math.sqrt([...got.values()][0] / [...want.values()][0]) : 4
      assert.equal(Number.isInteger(block), true, `${preset} frame ${n} block`)
      assert.equal(got.size, want.size, `${preset} frame ${n} colors`)
      for (const [key, count] of want) assert.equal(got.get(key), count * block * block, `${preset} frame ${n} ${key}`)
    }
  }
})

test("bounce moves on whole pixels and comes back to rest", () => {
  const frames = composeFrames(base({ skin: null }))
  const topRow = (f: ComposedFrame) => {
    for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) if (f.rgba[(y * f.w + x) * 4 + 3]) return y
    return -1
  }
  const rest = topRow(frames[0])
  const peak = Math.min(...frames.map(topRow))
  assert.equal(rest - peak, 20)
  assert.equal(topRow(frames[frames.length - 1]) > peak, true)
})

test("glitch stays inside the canvas and never adds a color", () => {
  const frames = composeFrames(base({ preset: "glitch", skin: null, background: INK }))
  const still = composeFrames(base({ preset: "still", skin: null, background: INK }))[0]
  // Room for the widest row shift on each side, plus the 2-pixel jolt on one frame.
  assert.equal(frames[0].w, still.w + 2 * GLITCH_MAX * 4 + 2 * 4)
  const clean = frames.filter((f) => colorCounts(f.rgba).size === colorCounts(frames[0].rgba).size)
  assert.equal(clean.length, frames.length)
  const distinct = new Set(frames.map((f) => Buffer.from(f.rgba).toString("base64")))
  assert.ok(distinct.size >= 5)
})

test("side by side shows both, one after the other plays a full loop of each", () => {
  const beside = composeFrames(base({ mode: "both" }))
  assert.equal(beside.length, presetFrames("bounce"))
  assert.deepEqual(beside[0].roles, ["face", "skin"])

  const swap = composeFrames(base({ mode: "both", layout: "swap" }))
  const n = presetFrames("bounce")
  assert.equal(swap.length, 2 * n)
  assert.ok(swap.slice(0, n).every((f) => f.roles.join() === "face"))
  assert.ok(swap.slice(n).every((f) => f.roles.join() === "skin"))
  assert.ok(swap.every((f) => f.w === swap[0].w && f.h === swap[0].h))
})

test("the face-to-skin flip holds each side, and plays as a turn with no skin", () => {
  const n = presetFrames("flip")
  const flip = composeFrames(base({ mode: "both", preset: "flip" }))
  assert.equal(flip.length, n)
  assert.deepEqual(flip[0].roles, ["face"])
  assert.deepEqual(flip[n / 2].roles, ["skin"])
  assert.equal(flipShowsSkin(0, n), false)
  assert.equal(flipShowsSkin(n / 2, n), true)
  const sides = flip.map((f) => f.roles[0])
  assert.ok(sides.filter((s) => s === "face").length >= n / 3)
  assert.ok(sides.filter((s) => s === "skin").length >= n / 3)

  const noSkin = composeFrames(base({ mode: "both", preset: "flip", skin: null }))
  assert.equal(noSkin.length, presetFrames("turn"))
  assert.ok(noSkin.every((f) => f.roles.join() === "face"))
})

test("square pads to a square, and a caption is crisp pixel text below the art", () => {
  const square = composeFrames(base({ mode: "both", shape: "square", background: INK }))
  assert.ok(square.every((f) => f.w === f.h))

  const plain = composeFrames(base({ background: INK, skin: null }))[0]
  const captioned = composeFrames(base({ background: INK, skin: null, caption: "GM from Guam" }))[0]
  assert.ok(captioned.h > plain.h)
  const counts = colorCounts(captioned.rgba)
  assert.ok((counts.get("240,241,240") ?? 0) > 0, "caption letters")
  // Only the art's colors, the background, and the two caption inks: nothing blended.
  assert.equal(counts.size, colorCounts(plain.rgba).size + 1)

  const missing = composeFrames(base({ mode: "skin", skin: null }))
  assert.deepEqual(missing[0].roles, ["face"])
  assert.deepEqual(composeFrames(base({ face: null, skin: null })), [])
})

test("share links carry only the settings that differ, and bad values fall back", () => {
  assert.equal(settingsToQuery(7141, DEFAULT_SETTINGS, ""), "id=7141")
  const custom = { ...DEFAULT_SETTINGS, preset: "flip" as const, background: "transparent" as const, size: "l" as const }
  const q = settingsToQuery(42, custom, "GM")
  assert.equal(q, "id=42&anim=flip&size=l&bg=transparent&text=GM")
  const params = new URLSearchParams(q)
  assert.deepEqual(settingsFromParams((k) => params.get(k)), custom)
  assert.deepEqual(
    settingsFromParams((k) => ({ anim: "<script>", bg: "cyan", size: "xxl" })[k] ?? null),
    DEFAULT_SETTINGS,
  )
})

function concat(parts: Uint8Array[]): Uint8Array {
  let n = 0
  for (const p of parts) n += p.byteLength
  const out = new Uint8Array(n)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.byteLength
  }
  return out
}

interface Decoded {
  w: number
  h: number
  frames: Array<{ rgba: Uint8Array; delayCs: number }>
  loops: boolean
}

/**
 * Independent GIF89a reader that composites frames the way a browser does:
 * sub-rectangles, the transparent index, and disposal 1 (keep) and 2 (clear the box).
 */
function decodeGif(bytes: Uint8Array): Decoded {
  assert.equal(String.fromCharCode(...bytes.subarray(0, 6)), "GIF89a")
  const w = bytes[6] | (bytes[7] << 8)
  const h = bytes[8] | (bytes[9] << 8)
  const packed = bytes[10]
  assert.ok(packed & 0x80, "global palette")
  const table = 1 << ((packed & 7) + 1)
  const palette = bytes.subarray(13, 13 + table * 3)
  let i = 13 + table * 3
  const canvas = new Uint8Array(w * h * 4)
  const frames: Decoded["frames"] = []
  let loops = false
  let gce = { disposal: 0, transparent: -1, delay: 0 }
  while (i < bytes.length && bytes[i] !== 0x3b) {
    if (bytes[i] === 0x21) {
      const label = bytes[i + 1]
      i += 2
      if (label === 0xf9) {
        const flags = bytes[i + 1]
        gce = { disposal: (flags >> 2) & 7, transparent: flags & 1 ? bytes[i + 4] : -1, delay: bytes[i + 2] | (bytes[i + 3] << 8) }
      }
      if (label === 0xff && String.fromCharCode(...bytes.subarray(i + 1, i + 12)) === "NETSCAPE2.0") loops = true
      while (bytes[i] !== 0) i += 1 + bytes[i]
      i += 1
      continue
    }
    assert.equal(bytes[i], 0x2c)
    const fx = bytes[i + 1] | (bytes[i + 2] << 8)
    const fy = bytes[i + 3] | (bytes[i + 4] << 8)
    const fw = bytes[i + 5] | (bytes[i + 6] << 8)
    const fh = bytes[i + 7] | (bytes[i + 8] << 8)
    assert.equal(bytes[i + 9] & 0x80, 0, "no local palette")
    assert.ok(fx + fw <= w && fy + fh <= h, "frame box inside the canvas")
    i += 10
    const minCodeSize = bytes[i]
    i += 1
    const parts: Uint8Array[] = []
    while (bytes[i] !== 0) {
      parts.push(bytes.subarray(i + 1, i + 1 + bytes[i]))
      i += 1 + bytes[i]
    }
    i += 1
    const idx = lzwDecode(minCodeSize, concat(parts), fw * fh)
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        const v = idx[y * fw + x]
        if (v === gce.transparent) continue
        const o = ((fy + y) * w + fx + x) * 4
        canvas.set([palette[v * 3], palette[v * 3 + 1], palette[v * 3 + 2], 255], o)
      }
    }
    frames.push({ rgba: new Uint8Array(canvas), delayCs: gce.delay })
    if (gce.disposal === 2) {
      for (let y = fy; y < fy + fh; y++) canvas.fill(0, (y * w + fx) * 4, (y * w + fx + fw) * 4)
    }
    gce = { disposal: 0, transparent: -1, delay: 0 }
  }
  return { w, h, frames, loops }
}

function lzwDecode(minCodeSize: number, data: Uint8Array, size: number): Uint8Array {
  const clear = 1 << minCodeSize
  const eoi = clear + 1
  let codeSize = minCodeSize + 1
  let next = eoi + 1
  const dict: number[][] = []
  for (let c = 0; c < clear; c++) dict[c] = [c]
  let acc = 0
  let nbits = 0
  let pos = 0
  const readCode = () => {
    while (nbits < codeSize) {
      if (pos >= data.length) return -1
      acc |= data[pos++] << nbits
      nbits += 8
    }
    const code = acc & ((1 << codeSize) - 1)
    acc >>>= codeSize
    nbits -= codeSize
    return code
  }
  const out: number[] = []
  let prev = -1
  while (out.length < size) {
    const code = readCode()
    if (code < 0 || code === eoi) break
    if (code === clear) {
      codeSize = minCodeSize + 1
      next = eoi + 1
      dict.length = clear
      prev = -1
      continue
    }
    let entry: number[]
    if (code < dict.length && dict[code]) entry = dict[code]
    else if (code === next && prev >= 0) entry = dict[prev].concat(dict[prev][0])
    else throw new Error(`bad lzw code ${code}`)
    for (const v of entry) out.push(v)
    if (prev >= 0 && next < 4096) {
      dict[next] = dict[prev].concat(entry[0])
      // The reader is one entry behind the writer, so it widens one code earlier.
      if (next === (1 << codeSize) - 1 && codeSize < 12) codeSize++
      next++
    }
    prev = code
  }
  assert.equal(out.length, size)
  return Uint8Array.from(out)
}

/** The frames a viewer sees, one per hundredth of a second, so merged holds compare equal. */
function timeline(frames: Array<{ rgba: Uint8Array; delayCs: number }>): string[] {
  const out: string[] = []
  for (const f of frames) {
    const key = Buffer.from(f.rgba).toString("base64")
    for (let t = 0; t < f.delayCs; t++) out.push(key)
  }
  return out
}

function asGifFrames(frames: ComposedFrame[], delay = 6): GifFrame[] {
  return frames.map((f) => ({ w: f.w, h: f.h, rgba: f.rgba, delayCs: delay }))
}

function sameTimeline(a: Array<{ rgba: Uint8Array; delayCs: number }>, b: Array<{ rgba: Uint8Array; delayCs: number }>, label: string) {
  const ta = timeline(a)
  const tb = timeline(b)
  assert.equal(ta.length, tb.length, `${label} total time`)
  for (let i = 0; i < ta.length; i++) if (ta[i] !== tb[i]) assert.fail(`${label} differs at ${i} cs`)
}

test("the GIF plays back exactly the frames the preview shows, on any background", () => {
  const cases: Array<[string, Partial<ComposeInput>]> = [
    ["bounce on ink", { mode: "both", background: INK }],
    ["bounce see-through", { mode: "both" }],
    ["flip on ink with caption", { mode: "both", preset: "flip", background: INK, caption: "Zulo #7141" }],
    ["flip see-through", { mode: "both", preset: "flip" }],
    ["glitch see-through", { preset: "glitch" }],
    ["spin square", { preset: "spin", shape: "square", background: INK }],
    ["still", { preset: "still", background: INK }],
  ]
  for (const [label, over] of cases) {
    const frames = asGifFrames(composeFrames(base(over)))
    const decoded = decodeGif(encodeGif(frames))
    assert.equal(decoded.w, frames[0].w, label)
    assert.equal(decoded.h, frames[0].h, label)
    assert.equal(decoded.loops, frames.length > 1, label)
    sameTimeline(decoded.frames, frames, label)
  }
})

test("held frames are merged and the optimized GIF is far smaller than full frames", () => {
  const frames = asGifFrames(composeFrames(base({ mode: "both", preset: "flip", background: INK, scale: 8 })))
  const merged = mergeRepeats(frames)
  assert.ok(merged.length < frames.length)
  assert.equal(
    merged.reduce((t, f) => t + f.delayCs, 0),
    frames.reduce((t, f) => t + f.delayCs, 0),
  )
  const small = encodeGif(frames)
  const full = encodeGif(frames, { optimize: false })
  sameTimeline(decodeGif(full).frames, frames, "full")
  assert.ok(small.byteLength < full.byteLength * 0.6, `${small.byteLength} vs ${full.byteLength}`)

  const bounce = asGifFrames(composeFrames(base({ mode: "both", background: CLEAR, scale: 8 })))
  assert.ok(encodeGif(bounce).byteLength < encodeGif(bounce, { optimize: false }).byteLength)
})

function ffmpegFrames(gif: Uint8Array, name: string): Buffer | null {
  const file = join(tmpdir(), name)
  writeFileSync(file, gif)
  const probe = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"], {
    encoding: "buffer",
    maxBuffer: 256 * 1024 * 1024,
  })
  if (probe.error) return null
  assert.equal(probe.status, 0, probe.stderr?.toString())
  return probe.stdout as Buffer
}

test("ffmpeg decodes the optimized GIF to the same pixels", () => {
  for (const [label, bg] of [
    ["ink", INK],
    ["clear", CLEAR],
  ] as const) {
    const frames = asGifFrames(composeFrames(base({ mode: "both", preset: "flip", background: bg, caption: "GM" })))
    const merged = mergeRepeats(frames)
    const raw = ffmpegFrames(encodeGif(frames), `nch-gif-${label}.gif`)
    if (!raw) return
    const size = frames[0].w * frames[0].h * 4
    assert.equal(raw.length, merged.length * size, label)
    merged.forEach((f, n) => {
      const got = raw.subarray(n * size, (n + 1) * size)
      for (let p = 0; p < size; p += 4) {
        if (f.rgba[p + 3] === 0) {
          assert.equal(got[p + 3], 0, `${label} frame ${n} alpha at ${p / 4}`)
          continue
        }
        if (got[p] !== f.rgba[p] || got[p + 1] !== f.rgba[p + 1] || got[p + 2] !== f.rgba[p + 2] || got[p + 3] !== 255) {
          assert.fail(`${label} frame ${n} pixel ${p / 4}`)
        }
      }
    })
  }
})

test("the encoder survives a full code table and a busy 255-color image", () => {
  const w = 300
  const h = 200
  const rgba = new Uint8Array(w * h * 4)
  let seed = 7
  for (let p = 0; p < w * h; p++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    const c = seed % 250
    rgba.set([c, (c * 7) & 255, (c * 13) & 255, 255], p * 4)
  }
  const second = new Uint8Array(rgba)
  for (let p = 0; p < 5000; p++) second.set([1, 2, 3, 255], p * 4)
  const frames: GifFrame[] = [
    { w, h, rgba, delayCs: 5 },
    { w, h, rgba: second, delayCs: 5 },
  ]
  const gif = encodeGif(frames)
  sameTimeline(decodeGif(gif).frames, frames, "busy")
  const raw = ffmpegFrames(gif, "nch-gif-busy.gif")
  if (!raw) return
  assert.equal(raw.length, 2 * w * h * 4)
  assert.ok(Buffer.from(rgba).equals(raw.subarray(0, w * h * 4)))
  assert.ok(Buffer.from(second).equals(raw.subarray(w * h * 4)))
})

test("routes are rate-limited before the upstream call, and the page stays a fan tool", () => {
  const skin = read("app/api/gif/arena-skin/route.ts")
  const agents = read("app/api/gif/agents/route.ts")
  assert.ok(skin.indexOf("enforceDualRateLimit(") >= 0 && skin.indexOf("enforceDualRateLimit(") < skin.indexOf("loadArenaSkinPng("))
  assert.ok(agents.indexOf("enforceDualRateLimit(") >= 0 && agents.indexOf("enforceDualRateLimit(") < agents.indexOf("lookupAgents("))
  assert.match(skin, /image\/png/)
  assert.doesNotMatch(skin, /registeredBy/)
  assert.doesNotMatch(agents, /registeredBy/)

  const page = read("app/gif/page.tsx")
  const ui = read("components/gif-creator/gif-creator.tsx")
  const art = read("components/gif-creator/load-art.ts")
  assert.match(page, /\{COPY\.fan\}/)
  assert.equal(COPY.fan, "Fan tool. Not official Normies content. The 40x40 face is on-chain; the full-body sprite is the Arena skin.")
  assert.match(ui, /Download GIF/)
  assert.match(ui, /Share GIF/)
  assert.match(ui, /navigator\.canShare/)
  assert.doesNotMatch(ui, /a\.click\(\)[\s\S]{0,80}revokeObjectURL/)
  assert.match(art, /imageSmoothingEnabled = false/)
  assert.match(ui, /imageSmoothingEnabled = false/)
  assert.doesNotMatch(ui + page, /registeredBy|ConnectWallet|writeContract|signTypedData|sendTransaction/)
  for (const line of Object.values(COPY)) assert.doesNotMatch(line, /!/)

  const header = read("components/zulo-chrome-header.tsx")
  const home = read("app/page.tsx")
  assert.ok(header.indexOf('href="/burn"') < header.indexOf('href="/gif"'))
  assert.ok(header.indexOf('href="/gif"') < header.indexOf('href="/paths"'))
  assert.ok(home.indexOf('href: "/burn"') < home.indexOf('href: "/gif"'))
  assert.ok(home.indexOf('href: "/gif"') < home.indexOf('href: "/paths"'))
  assert.match(read("app/sitemap.ts"), /\/gif/)
})
