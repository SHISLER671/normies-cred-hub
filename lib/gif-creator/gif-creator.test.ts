import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import { agentIdentityUrl, agentSearchUrl, publicAgentList, toPublicAgent } from "./agents"
import { COPY } from "./copy"
import { composeFrame } from "./compose"
import { encodeGif } from "./encode"
import { FRAME_COUNT } from "./presets"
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

test("presets move pixels on whole pixels and keep one canvas size", () => {
  const face = solid(2, 2, [255, 0, 0, 255])
  const skin = solid(2, 1, [0, 0, 255, 255])
  const base = { face, skin, mode: "face" as const, layout: "beside" as const, scale: 1, background: [0, 0, 0, 0] as const, caption: "" }
  const frames = Array.from({ length: FRAME_COUNT }, (_, frame) => composeFrame({ ...base, preset: "bounce", frame }))
  assert.ok(frames.every((f) => f.w === frames[0].w && f.h === frames[0].h))
  assert.deepEqual(at(frames[0], 0, 2), [255, 0, 0, 255])
  assert.deepEqual(at(frames[2], 0, 4), [255, 0, 0, 255])
  assert.deepEqual(at(frames[2], 0, 2), [0, 0, 0, 0])

  const both = composeFrame({ ...base, mode: "both", preset: "bounce", frame: 0 })
  assert.ok(both.w > frames[0].w)
  assert.deepEqual(both.roles, ["face", "skin"])

  const flip0 = composeFrame({ ...base, mode: "both", preset: "flip", frame: 0 })
  const flip4 = composeFrame({ ...base, mode: "both", preset: "flip", frame: 4 })
  assert.deepEqual(flip0.roles, ["face"])
  assert.deepEqual(flip4.roles, ["skin"])
  assert.equal(flip0.w, flip4.w)
  assert.equal(flip0.h, flip4.h)

  const spin0 = composeFrame({ ...base, skin: null, preset: "spin", frame: 0 })
  const spin1 = composeFrame({ ...base, skin: null, preset: "spin", frame: 1 })
  assert.equal(spin0.w, spin1.w)
  assert.deepEqual(at(spin0, 0, 0), [255, 0, 0, 255])
  assert.equal(spin1.rgba.some((v, i) => i % 4 === 0 && v === 255), true)
})

test("a caption is pixel text and a missing skin falls back to the face", () => {
  const face = solid(4, 4, [255, 0, 0, 255])
  const framed = composeFrame({
    face,
    skin: null,
    mode: "both",
    layout: "beside",
    preset: "bounce",
    frame: 0,
    scale: 1,
    background: [26, 27, 28, 255],
    caption: "Hi",
  })
  assert.deepEqual(framed.roles, ["face"])
  assert.ok(framed.h > 4)
  assert.equal(framed.rgba.includes(227), true)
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

/** Independent GIF89a reader, used to check the encoder against its own bytes and against ffmpeg. */
function decodeGif(bytes: Uint8Array): { w: number; h: number; frames: Uint8Array[] } {
  assert.equal(String.fromCharCode(...bytes.subarray(0, 6)), "GIF89a")
  const w = bytes[6] | (bytes[7] << 8)
  const h = bytes[8] | (bytes[9] << 8)
  const packed = bytes[10]
  assert.ok(packed & 0x80)
  const bits = (packed & 7) + 1
  const table = 1 << bits
  let i = 13 + table * 3
  const frames: Uint8Array[] = []
  while (i < bytes.length && bytes[i] !== 0x3b) {
    if (bytes[i] === 0x21) {
      const label = bytes[i + 1]
      i += 2
      if (label === 0xff || label === 0xf9 || label === 0xfe || label === 0x01) {
        if (label !== 0xf9) {
          const block = bytes[i]
          i += 1 + block
        } else {
          i += 1 + bytes[i]
        }
        while (bytes[i] !== 0) i += 1 + bytes[i]
        i += 1
        continue
      }
    }
    assert.equal(bytes[i], 0x2c)
    const iw = bytes[i + 5] | (bytes[i + 6] << 8)
    const ih = bytes[i + 7] | (bytes[i + 8] << 8)
    i += 10
    const minCodeSize = bytes[i]
    i += 1
    const parts: Uint8Array[] = []
    while (bytes[i] !== 0) {
      const n = bytes[i]
      parts.push(bytes.subarray(i + 1, i + 1 + n))
      i += 1 + n
    }
    i += 1
    frames.push(lzwDecode(minCodeSize, concat(parts), iw * ih))
  }
  return { w, h, frames }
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
  const read = () => {
    while (nbits < codeSize) {
      if (pos >= data.length) return -1
      acc |= data[pos++] << nbits
      nbits += 8
    }
    const mask = (1 << codeSize) - 1
    const code = acc & mask
    acc >>>= codeSize
    nbits -= codeSize
    return code
  }
  const out: number[] = []
  let prev = -1
  while (out.length < size) {
    const code = read()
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
      if (next === 1 << codeSize && codeSize < 12) codeSize++
      next++
    }
    prev = code
  }
  assert.equal(out.length, size)
  return Uint8Array.from(out)
}

test("encodeGif writes a looping GIF89a ffmpeg can decode", () => {
  const rgba = new Uint8Array([
    255, 0, 0, 255, 0, 255, 0, 255,
    0, 0, 255, 255, 0, 0, 0, 0,
  ])
  const second = new Uint8Array(rgba)
  second.set([255, 255, 0, 255], 0)
  const gif = encodeGif([
    { w: 2, h: 2, rgba, delayCs: 10 },
    { w: 2, h: 2, rgba: second, delayCs: 10 },
  ])
  assert.equal(String.fromCharCode(...gif.subarray(0, 6)), "GIF89a")
  assert.ok(gif.includes(0x21) && gif[gif.length - 1] === 0x3b)
  assert.ok(gif.includes("NETSCAPE2.0".charCodeAt(0)))
  const decoded = decodeGif(gif)
  assert.equal(decoded.w, 2)
  assert.equal(decoded.h, 2)
  assert.equal(decoded.frames.length, 2)
  assert.deepEqual([...decoded.frames[0]], [1, 2, 3, 0])
  assert.notEqual(decoded.frames[0][0], decoded.frames[1][0])

  const file = join(tmpdir(), "nch-gif-creator.gif")
  writeFileSync(file, gif)
  const probe = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"], { encoding: "buffer" })
  if (probe.error) return
  assert.equal(probe.status, 0, probe.stderr?.toString())
  const raw = probe.stdout as Buffer
  assert.equal(raw.length, 2 * 2 * 4 * 2)
  assert.deepEqual([...raw.subarray(0, 4)], [255, 0, 0, 255])
  assert.deepEqual([...raw.subarray(4, 8)], [0, 255, 0, 255])
  assert.deepEqual([...raw.subarray(8, 12)], [0, 0, 255, 255])
  assert.equal(raw[15], 0)
  assert.deepEqual([...raw.subarray(16, 20)], [255, 255, 0, 255])
})

test("a full-size face gif stays the same size and color through ffmpeg", () => {
  const w = 40
  const h = 40
  const rgba = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const on = (x + y) % 5 === 0
      rgba[i] = on ? 200 : 26
      rgba[i + 1] = on ? 40 : 27
      rgba[i + 2] = on ? 90 : 28
      rgba[i + 3] = 255
    }
  }
  const gif = encodeGif([{ w, h, rgba, delayCs: 8 }])
  assert.equal(String.fromCharCode(...gif.subarray(0, 6)), "GIF89a")
  const file = join(tmpdir(), "nch-gif-face.gif")
  writeFileSync(file, gif)
  const probe = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"], { encoding: "buffer" })
  if (probe.error) return
  assert.equal(probe.status, 0, probe.stderr?.toString())
  const raw = probe.stdout as Buffer
  assert.equal(raw.length, w * h * 4)
  assert.deepEqual([...raw.subarray(0, 4)], [200, 40, 90, 255])
  assert.deepEqual([...raw.subarray(4, 8)], [26, 27, 28, 255])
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
