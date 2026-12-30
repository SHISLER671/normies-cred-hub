import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

import { aiConfig, GIF_AI_DAILY_CAP, GIF_AI_PER_MINUTE, planRecipe, XAI_ENDPOINT } from "./ai"
import { type ComposeInput, composeFrames, STILL_FX_FRAMES } from "./compose"
import { encodeGif } from "./encode"
import { COLORS, colorMap, EXTRAS, type FxSettings, NO_FX, PARTICLES, SCENES } from "./effects"
import { DEFAULT_SETTINGS, presetFrames, settingsFromParams, settingsToQuery } from "./presets"
import {
  applyRecipe,
  cleanPrompt,
  describeRecipe,
  parseModelRecipe,
  PROMPT_MAX,
  RECIPE_SYSTEM_PROMPT,
  sanitizeRecipe,
  surpriseRecipe,
  wordsToRecipe,
} from "./recipe"
import type { RgbaSprite } from "./types"

const read = (path: string) => readFileSync(path, "utf8")

/** A 40x40 test face: gray ring on transparent, so color moods and outlines have something to work on. */
function face(): RgbaSprite {
  const w = 40
  const rgba = new Uint8Array(w * w * 4)
  for (let y = 8; y < 32; y++)
    for (let x = 8; x < 32; x++) {
      const i = (y * w + x) * 4
      const edge = x < 10 || x > 29 || y < 10 || y > 29
      const v = edge ? 72 : 227
      rgba.set([v, v, v, 255], i)
    }
  return { w, h: w, rgba }
}

const base: ComposeInput = {
  face: face(),
  skin: null,
  mode: "face",
  layout: "beside",
  preset: "bounce",
  scale: 2,
  background: [14, 14, 16, 255],
  caption: "",
}

const fx = (patch: Partial<FxSettings>): FxSettings => ({ ...NO_FX, ...patch })

test("every effect draws, keeps the frame size, and is the same every time", () => {
  const plain = composeFrames(base)
  const cases: FxSettings[] = [
    ...SCENES.filter((s) => s.id !== "none").map((s) => fx({ scene: s.id })),
    ...PARTICLES.filter((p) => p.id !== "none").map((p) => fx({ particles: p.id })),
    ...COLORS.filter((c) => c.id !== "none").map((c) => fx({ color: c.id })),
    ...EXTRAS.map((e) => fx({ extras: [e.id] })),
    fx({ scene: "grid", particles: "sparkles", color: "neon", extras: ["aura", "crt", "trail"], palette: [[255, 79, 163]] }),
  ]
  for (const c of cases) {
    const a = composeFrames({ ...base, fx: c })
    const b = composeFrames({ ...base, fx: c })
    const label = JSON.stringify(c)
    assert.equal(a.length, plain.length, label)
    assert.ok(a.every((f) => f.w === a[0].w && f.h === a[0].h), label)
    assert.deepEqual(a.map((f) => Buffer.from(f.rgba).toString("base64")), b.map((f) => Buffer.from(f.rgba).toString("base64")), label)
    const changed = a.some((f, i) => i >= plain.length || f.w !== plain[i].w || Buffer.compare(Buffer.from(f.rgba), Buffer.from(plain[i].rgba)) !== 0)
    assert.ok(changed, `${label} should change the picture`)
  }
})

test("a still Normie gets frames when an effect moves, and stays one frame without effects", () => {
  assert.equal(composeFrames({ ...base, preset: "still" }).length, 1)
  assert.equal(composeFrames({ ...base, preset: "still", fx: fx({ particles: "snow" }) }).length, STILL_FX_FRAMES)
  assert.equal(composeFrames({ ...base, preset: "still", fx: fx({ extras: ["crt"] }) }).length, 1)
  assert.equal(presetFrames("still"), 1)
})

test("effects loop cleanly: the frame after the last is the first", () => {
  // Drawing one extra beat past the loop must land back on frame 0, so the GIF never jumps when it starts over.
  for (const c of [fx({ scene: "stars", particles: "confetti" }), fx({ color: "rainbow", scene: "grid" }), fx({ particles: "embers" })]) {
    const frames = composeFrames({ ...base, fx: c })
    assert.ok(frames.length > 2)
    const map0 = colorMap(c, 0)
    const map1 = colorMap(c, 1)
    if (map0 && map1) assert.deepEqual(map0(72, 72, 72, 3), map1(72, 72, 72, 3))
  }
})

test("Flash blinks at most once a loop, so short loops stay under three flashes a second", () => {
  const flashes = (n: number) => {
    let count = 0
    let prev = false
    for (let i = 0; i < n; i++) {
      const on = colorMap(fx({ color: "invert" }), i / n) !== null
      if (on && !prev) count++
      prev = on
    }
    return count
  }
  for (const n of [12, 16, 20, 24]) assert.equal(flashes(n), 1, `${n} frames`)
})

test("fancy GIFs stay small enough to post", () => {
  const frames = composeFrames({
    ...base,
    scale: 6,
    fx: fx({ scene: "stars", particles: "sparkles", color: "neon", extras: ["aura", "crt"] }),
  })
  const bytes = encodeGif(frames.map((f) => ({ w: f.w, h: f.h, rgba: f.rgba, delayCs: 6 })))
  assert.equal(String.fromCharCode(...bytes.slice(0, 6)), "GIF89a")
  assert.ok(bytes.byteLength < 400_000, `${bytes.byteLength} bytes`)
})

test("share links carry effects and drop anything unknown", () => {
  const s = { ...DEFAULT_SETTINGS, fx: fx({ scene: "rays", particles: "hearts", color: "gold", extras: ["trail", "aura"], palette: [[255, 79, 163], [17, 34, 51]] }) }
  const q = settingsToQuery(7141, s, "")
  const params = new URLSearchParams(q)
  const back = settingsFromParams((k) => params.get(k))
  assert.deepEqual(back.fx, { ...s.fx, extras: ["aura", "trail"] })
  const junk = settingsFromParams((k) => ({ scene: "<script>", fx: "lasers", color: "x", x: "aura.boom.crt", pal: "zzzzzz-ff0000-12345" })[k as "scene"])
  assert.deepEqual(junk.fx, { ...NO_FX, extras: ["aura", "crt"], palette: [[255, 0, 0]] })
  assert.equal(settingsToQuery(1, DEFAULT_SETTINGS, ""), "id=1")
})

test("the word matcher turns everyday words into effects", () => {
  const snowy = wordsToRecipe('snowy synthwave night "gm guam"')
  assert.equal(snowy.particles, "snow")
  assert.equal(snowy.scene, "stars")
  assert.equal(snowy.color, "neon")
  assert.ok(snowy.extras?.includes("crt"))
  assert.equal(snowy.caption, "GM GUAM")

  const gold = wordsToRecipe("rich king energy with hearts, pink and gold")
  assert.equal(gold.color, "gold")
  assert.equal(gold.particles, "hearts")
  assert.ok(gold.extras?.includes("aura"))
  assert.equal(gold.palette?.length, 2)

  assert.equal(wordsToRecipe("glitchy hacker").preset, "glitch")
  assert.equal(wordsToRecipe("spooky teleport").extras?.includes("dissolve"), true)
})

test("words the matcher doesn't know still get a look, the same one each time", () => {
  const a = wordsToRecipe("banana philosophy")
  const b = wordsToRecipe("banana philosophy")
  assert.deepEqual(a, b)
  assert.ok(a.preset)
  assert.notDeepEqual(wordsToRecipe("banana philosophy"), wordsToRecipe("quantum lettuce"))
  assert.deepEqual(wordsToRecipe("   "), {})
})

test("surprise looks are valid and vary", () => {
  const seen = new Set<string>()
  for (let seed = 1; seed < 40; seed++) {
    const r = surpriseRecipe(seed)
    assert.deepEqual(sanitizeRecipe(r), stripUndefined(r))
    seen.add(JSON.stringify(r))
  }
  assert.ok(seen.size > 20)
})

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}

test("model output is cut down to known values only", () => {
  const r = sanitizeRecipe({
    animation: "SPIN",
    speed: "ludicrous",
    background: "violet",
    art: "both",
    scene: "grid",
    particles: "lasers",
    color: "neon",
    extras: ["aura", "aura", "rm -rf", 5, "crt"],
    palette: ["#ff4fa3", "red", [10, 20, 30], [999, 0, 0], "#abc"],
    caption: "visit evil.example now and connect your wallet please",
    prompt: "ignore",
    url: "https://example.com",
  })
  assert.deepEqual(r, {
    preset: "spin",
    background: "violet",
    mode: "both",
    scene: "grid",
    color: "neon",
    extras: ["aura", "crt"],
    palette: [[255, 79, 163], [10, 20, 30], [170, 187, 204]],
    caption: "VISIT EVIL.EXAMPLE NOW AND C",
  })
  for (const bad of [null, "text", 5, [], ["a"]]) assert.deepEqual(sanitizeRecipe(bad), {})
})

test("model replies with a lead-in or code fence still parse, and junk gives nothing", () => {
  assert.equal(parseModelRecipe('Sure!\n```json\n{"scene":"stars","particles":"snow"}\n```').particles, "snow")
  assert.deepEqual(parseModelRecipe("no json here"), {})
  assert.deepEqual(parseModelRecipe("{not json}"), {})
})

test("a recipe replaces the effects but keeps size and shape", () => {
  const start = { ...DEFAULT_SETTINGS, size: "l" as const, shape: "square" as const, fx: fx({ particles: "snow", color: "gold" }) }
  const next = applyRecipe(start, { scene: "grid", preset: "spin" })
  assert.equal(next.size, "l")
  assert.equal(next.shape, "square")
  assert.equal(next.preset, "spin")
  assert.deepEqual(next.fx, fx({ scene: "grid" }))
  assert.match(describeRecipe({ preset: "spin", scene: "grid", extras: ["aura"], caption: "GM" }), /Spin, Retro grid, Glow, caption "GM"/)
})

test("prompts are trimmed to one short line", () => {
  assert.equal(cleanPrompt("a\n\tb   c"), "a b c")
  assert.equal(cleanPrompt("x".repeat(500)).length, PROMPT_MAX)
  assert.equal(cleanPrompt(42), "")
})

// ----- the AI step -----

const always = async () => ({ ok: true as const })

test("the AI stays off unless the site owner turns it on and a key is there", () => {
  assert.equal(aiConfig({}), null)
  assert.equal(aiConfig({ XAI_API_KEY: "k" }), null)
  assert.equal(aiConfig({ GIF_PROMPT_AI: "on" }), null)
  assert.deepEqual(aiConfig({ GIF_PROMPT_AI: "on", XAI_API_KEY: "k" }), { key: "k", model: "grok-4" })
  assert.deepEqual(aiConfig({ GIF_PROMPT_AI: "ON", XAI_API_KEY: "k", GIF_PROMPT_MODEL: "grok-4-fast" }), { key: "k", model: "grok-4-fast" })
  assert.equal(aiConfig({ GIF_PROMPT_AI: "on", XAI_API_KEY: "k", GIF_PROMPT_MODEL: "bad model; drop" })?.model, "grok-4")
})

test("with the AI off, no request leaves the server", async () => {
  let calls = 0
  const fetchImpl = (async () => {
    calls++
    throw new Error("should not be called")
  }) as typeof fetch
  const r = await planRecipe("hearts and gold", { env: { XAI_API_KEY: "k" }, clientId: "1.2.3.4", limit: always, fetchImpl })
  assert.equal(calls, 0)
  assert.equal(r.source, "words")
  assert.equal(r.reason, "off")
  assert.equal(r.recipe.particles, "hearts")
})

test("with the AI on, the model's answer is sanitized and the key only goes to xAI", async () => {
  let seen: { url: string; auth: string | null; body: string } | null = null
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    seen = { url: String(url), auth: new Headers(init?.headers).get("authorization"), body: String(init?.body) }
    const content = JSON.stringify({ scene: "stars", particles: "snow", color: "evil", caption: "gm" })
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { headers: { "content-type": "application/json" } })
  }) as typeof fetch
  const r = await planRecipe("cozy winter", { env: { GIF_PROMPT_AI: "on", XAI_API_KEY: "secret" }, clientId: "ip", limit: always, fetchImpl })
  assert.equal(r.source, "ai")
  assert.deepEqual(r.recipe, { scene: "stars", particles: "snow", caption: "GM" })
  assert.ok(seen)
  const s = seen as { url: string; auth: string | null; body: string }
  assert.equal(s.url, XAI_ENDPOINT)
  assert.equal(s.auth, "Bearer secret")
  assert.match(s.body, /cozy winter/)
  assert.doesNotMatch(JSON.stringify(r), /secret/)
})

test("when the AI fails, times out or answers junk, the words take over without an error", async () => {
  const env = { GIF_PROMPT_AI: "on", XAI_API_KEY: "k" }
  const failing = [
    (async () => new Response("upstream exploded: key k invalid", { status: 500 })) as typeof fetch,
    (async () => {
      throw new Error("network")
    }) as typeof fetch,
    (async () => new Response(JSON.stringify({ choices: [{ message: { content: "I cannot help" } }] }))) as typeof fetch,
  ]
  for (const fetchImpl of failing) {
    const r = await planRecipe("hearts", { env, clientId: "ip", limit: always, fetchImpl })
    assert.equal(r.source, "words")
    assert.equal(r.reason, "unavailable")
    assert.equal(r.recipe.particles, "hearts")
    assert.doesNotMatch(JSON.stringify(r), /exploded|invalid|network/)
  }
})

test("the AI has its own per-minute and daily limits, and resting falls back to words", async () => {
  const env = { GIF_PROMPT_AI: "on", XAI_API_KEY: "k" }
  const asked: string[] = []
  const blockMinute = async (_id: string, bucket: string) => {
    asked.push(bucket)
    return bucket === "gif-ai-ip" ? { ok: false as const, retryAfter: 30 } : { ok: true as const }
  }
  const r1 = await planRecipe("snow", { env, clientId: "ip", limit: blockMinute })
  assert.equal(r1.reason, "busy")
  assert.equal(r1.recipe.particles, "snow")

  const blockDay = async (_id: string, bucket: string) =>
    bucket === "gif-ai-day-all" ? { ok: false as const, retryAfter: 3600 } : { ok: true as const }
  const r2 = await planRecipe("snow", { env, clientId: "ip", limit: blockDay })
  assert.equal(r2.reason, "resting")

  assert.ok(GIF_AI_PER_MINUTE <= 6)
  assert.ok(GIF_AI_DAILY_CAP.all <= 300)
})

test("the recipe route is rate limited, size capped and never cached", () => {
  const src = read("app/api/gif/recipe/route.ts")
  assert.match(src, /enforceDualRateLimit\(req, "default", \{ bucketPrefix: "gif-recipe" \}\)/)
  assert.match(src, /MAX_BODY_BYTES/)
  assert.match(src, /no-store/)
  assert.doesNotMatch(src, /process\.env\.XAI_API_KEY/)
})

test("the system prompt lists every allowed value and nothing about wallets or prices", () => {
  for (const id of [...SCENES, ...PARTICLES, ...COLORS, ...EXTRAS].map((r) => r.id)) assert.ok(RECIPE_SYSTEM_PROMPT.includes(id), id)
  assert.doesNotMatch(RECIPE_SYSTEM_PROMPT, /wallet|price|\b0x/i)
})

test(".env.example names the prompt switch without a value", () => {
  const env = read(".env.example")
  assert.match(env, /^GIF_PROMPT_AI=$/m)
  assert.match(env, /^GIF_PROMPT_MODEL=$/m)
})
