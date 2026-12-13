// Arena sector of the record card, against real official API responses pinned in lib/record-card/fixtures/:
// arena-normie-7141.json is the live shape read on 2026-11-17 (after the launch-weekend contract migration (block 26421529); owner redacted);
// arena-normie-7141-v1.json and arena-normie-4242-not-entered.json are the launch-weekend shape, now refused.
// Cases built by spreading ZULO with changed fields are synthetic and say so.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import {
  ARENA_RANK_MINIMUM,
  ARENA_RANK_OFF_REASON,
  ARENA_SOURCES,
  ArenaSourceError,
  loadArenaSector,
  NOT_IN_OFFICIAL_DATA,
  officialArenaSource,
  parseAnyRoundStarted,
  parseArenaLiveRound,
  parseArenaNormie,
  parseArenaRoundPool,
} from "./arena"
import { buildRecordCard, type RecordCardInputs } from "./build"

const NOW = "2026-11-17T00:00:00.000Z"
const fixture = (name: string): unknown => JSON.parse(readFileSync(`lib/record-card/fixtures/${name}.json`, "utf8"))
const ZULO = fixture("arena-normie-7141") as Record<string, unknown>
const ZULO_V1 = fixture("arena-normie-7141-v1") as Record<string, unknown>
const NOT_ENTERED_V1 = fixture("arena-normie-4242-not-entered") as Record<string, unknown>
const STATUS = fixture("arena-status") as Record<string, unknown>
/** Live GET /arena/status, 2026-11-17 08:07 ChST, trimmed by Ryan to the round fields (its prize and pool fields left out). */
const STATUS_OPEN = fixture("arena-status-round1-open") as Record<string, unknown>
/** Real GET /arena/status, read 2026-11-18 01:30 UTC, untouched except the tx hash (zeroed). Round 1 open, pool "200". */
const STATUS_FULL = fixture("arena-status-2026-11-18") as Record<string, unknown>
const withFullRound = (round: Record<string, unknown>) => ({ ...STATUS_FULL, round: { ...(STATUS_FULL.round as object), ...round } })
const withRound = (round: Record<string, unknown>) => ({ ...STATUS_OPEN, round: { ...(STATUS_OPEN.round as object), ...round } })
/** Synthetic: a Normie that never registered, in the live shape. */
const NOT_ENTERED = { ...ZULO, tokenId: "4242", state: "unregistered", registered: false, agentId: null, skins: 0, roundsPlayed: 0, lastRound: null, wins: 0, inCurrentRound: false }
/** Synthetic: in the current round but no round counted yet. */
const ENTERED_NOT_PLAYED = { ...ZULO, roundsPlayed: 0, lastRound: null, wins: 0 }
/** Synthetic: registered, waiting for a seat, never played. */
const REGISTERED_WAITING = { ...ZULO, roundsPlayed: 0, lastRound: null, wins: 0, inCurrentRound: false }

/**
 * The record's fields that follow the sector's state. `pixels_net` is left out: it is retired and always pending with
 * its own reason ("Replaced by prize_won. NCH does not show net figures."), which its own tests pin.
 */
const stateFields = (record: object) => Object.entries(record).filter(([key]) => key !== "pixels_net").map(([, f]) => f as { value: unknown; label: string; pending_reason?: string })
/** Sector JSON for the "no money wording" checks, without the field name `prize_won` itself (a pending field with no value). */
const wording = (v: unknown) => JSON.stringify(v).replace(/prize_won/g, "")

type Reply = { status: number; body: unknown } | "throws"
/** A stub of the official API: answers per path and records what was asked. */
function api(replies: Record<string, Reply>) {
  const asked: string[] = []
  const get = async (path: string) => {
    asked.push(path)
    const r = replies[path]
    if (!r || r === "throws") throw new Error("connection refused")
    return r
  }
  return { source: officialArenaSource(get), asked }
}
const live = (tokenId: number, replies: Record<string, Reply>) => {
  const a = api(replies)
  return loadArenaSector(tokenId, NOW, { status: "LIVE", sources: [a.source] }).then((sector) => ({ sector, asked: a.asked }))
}
const ok = (body: unknown): Reply => ({ status: 200, body })

describe("the pinned live response is what the code expects (field names seen, not guessed)", () => {
  it("/arena/normie/7141 (2026-11-17): registered, in the current round, one round played, no line fields", () => {
    for (const key of ["tokenId", "registered", "inCurrentRound", "roundsPlayed", "wins", "lastRound", "blockNumber"]) {
      assert.ok(key in ZULO, key)
    }
    for (const gone of ["inLine", "ticket", "position", "needsFunds"]) assert.equal(gone in ZULO, false, gone)
    assert.equal(ZULO.tokenId, "7141")
    assert.equal(ZULO.registered, true)
    assert.equal(ZULO.inCurrentRound, true)
    assert.equal(ZULO.roundsPlayed, 1)
    assert.equal(ZULO.agentId, "32626")
  })
})

describe("live data: Zulo after the migration", () => {
  it("one round played and wins are verified counts; line fields are pending, not in official data", async () => {
    const { sector, asked } = await live(7141, { "/arena/normie/7141": ok(ZULO) })
    assert.equal(sector.status, "unranked")
    assert.equal(sector.status_text, "Building a record: 1 round played")
    assert.equal(sector.watch_url, "https://arena.normies.art/world/pixel?follow=7141", "official watch link (Arena guide)")
    assert.equal(sector.profile_url, "https://arena.normies.art/world/normie/7141", "its life page on the Arena site")
    assert.equal(sector.skin_image_url, "https://arena.normies.art/api/world/skin/png?id=7141", "skins: 1 in the official data")
    assert.deepEqual({ v: sector.entry?.state?.value, ref: sector.entry?.state?.source.ref }, { v: "Active: plays every free round, and paid rounds while topped up", ref: "GET /arena/normie/7141 → state" })
    assert.deepEqual({ v: sector.entry?.agent_id?.value, l: sector.entry?.agent_id?.label }, { v: 32626, l: "verified" })
    assert.deepEqual({ v: sector.entry?.skins?.value, l: sector.entry?.skins?.label }, { v: 1, l: "verified" })
    assert.deepEqual(asked, ["/arena/normie/7141", "/arena/status", "/arena/normie/7141/rounds"], "one status read and one round-list read per card; here both fail and the card still builds")
    assert.deepEqual({ v: sector.entry?.entered.value, l: sector.entry?.entered.label }, { v: true, l: "verified" })
    assert.equal(sector.entry?.entered.source.ref, "GET /arena/normie/7141 → registered, roundsPlayed, inCurrentRound")
    assert.equal(sector.entry?.entered.source_block, 26421529)
    for (const f of [sector.entry?.in_line, sector.entry?.line_position]) {
      assert.equal(f?.value, null)
      assert.equal(f?.label, "pending")
      assert.equal(f?.pending_reason, NOT_IN_OFFICIAL_DATA)
    }
    assert.deepEqual({ v: sector.record.matches.value, l: sector.record.matches.label, ref: sector.record.matches.source.ref }, { v: 1, l: "verified", ref: "GET /arena/normie/7141 → roundsPlayed" })
    assert.deepEqual({ v: sector.record.wins.value, l: sector.record.wins.label }, { v: 0, l: "verified" })
    assert.deepEqual({ v: sector.record.losses.value, r: sector.record.losses.pending_reason }, { v: null, r: "the official data doesn't publish losses" })
    assert.deepEqual({ v: sector.record.pixels_net.value, r: sector.record.pixels_net.pending_reason }, { v: null, r: "Replaced by prize_won. NCH does not show net figures." })
    assert.deepEqual({ v: sector.record.prize_won?.value, l: sector.record.prize_won?.label, r: sector.record.prize_won?.pending_reason }, { v: null, l: "pending", r: "the round list couldn't be read in full, so the total isn't shown" })
    assert.equal(sector.record.last_match_at.value, null)
    assert.deepEqual(sector.rank, { ranked: false, score: null, reason: ARENA_RANK_OFF_REASON })
  })
  it("Arena level, balance and #PIXEL amounts are never shown, even when they are not zero (synthetic values)", async () => {
    const rich = { ...ZULO, level: "987654", balance: "876543", pixelsWon: "765432", pixelsCharged: "654321", pixelsRefunded: "543210", deposited: "432109", withdrawn: "321098" }
    const { sector } = await live(7141, { "/arena/normie/7141": ok(rich) })
    const json = JSON.stringify(sector)
    for (const n of ["987654", "876543", "765432", "654321", "543210", "432109", "321098"]) assert.equal(json.includes(n), false, n)
    assert.doesNotMatch(json, /pixelsWon|pixelsCharged|pixelsRefunded|balance|deposited|withdrawn|"level"/)
  })
  it("the one ranking minimum is 10 rounds and 14 days since the first round (no opponents rule); the card itself never ranks", async () => {
    assert.deepEqual(ARENA_RANK_MINIMUM, { rounds: 10, days: 14 })
    const { sector } = await live(7141, { "/arena/normie/7141": ok({ ...ZULO, roundsPlayed: 50, wins: 40, lastRound: 50 }) })
    assert.equal(sector.status, "unranked")
    assert.deepEqual(sector.rank, { ranked: false, score: null, reason: "Ranking is off until 10 rounds and 14 days since its first round, from official results" })
  })
  it("a burned Normie (synthetic burned=true) is read the same way: the parser doesn't use the flag and invents nothing from it", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok({ ...ZULO, burned: true }) })
    assert.equal(sector.status, "unranked")
    assert.equal(sector.record.matches.value, 1)
    assert.doesNotMatch(JSON.stringify(sector), /burn/i)
  })
})

describe("the round in progress (GET /arena/status, read once per card)", () => {
  it("open round that Zulo last played: 'Playing Round 1 now', wins shown but labelled round in progress", async () => {
    const { sector, asked } = await live(7141, { "/arena/normie/7141": ok(ZULO), "/arena/status": ok(STATUS_OPEN) })
    assert.equal(sector.status, "unranked")
    assert.equal(sector.status_text, "Playing Round 1 now: 1 round counted so far")
    assert.deepEqual({ v: sector.record.wins.value, l: sector.record.wins.label }, { v: 0, l: "round in progress" })
    assert.deepEqual({ v: sector.record.matches.value, l: sector.record.matches.label }, { v: 1, l: "verified" })
    assert.deepEqual(asked, ["/arena/normie/7141", "/arena/status", "/arena/normie/7141/rounds"], "exactly one status read, then the round list")
    assert.deepEqual(sector.rank, { ranked: false, score: null, reason: ARENA_RANK_OFF_REASON })
  })
  it("ended round: back to 'Building a record', wins verified", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok(ZULO), "/arena/status": ok(withRound({ ended: true, status: "ended" })) })
    assert.equal(sector.status_text, "Building a record: 1 round played")
    assert.equal(sector.record.wins.label, "verified")
  })
  it("an open round that isn't the one this Normie last played: 'Building a record'", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok(ZULO), "/arena/status": ok({ ...withRound({ round: 2 }), currentRound: 2 }) })
    assert.equal(sector.status_text, "Building a record: 1 round played")
  })
  it("status unavailable (throws or 500): 'Building a record', and the card still builds", async () => {
    for (const reply of ["throws", { status: 500, body: { error: "boom" } }] as Reply[]) {
      const { sector } = await live(7141, { "/arena/normie/7141": ok(ZULO), "/arena/status": reply })
      assert.equal(sector.status, "unranked")
      assert.equal(sector.status_text, "Building a record: 1 round played")
      assert.equal(sector.record.wins.label, "verified")
    }
  })
  it("malformed status is unknown, never a guess", async () => {
    const bad: unknown[] = [
      null,
      [],
      { ...STATUS_OPEN, currentRound: "one" },
      { ...STATUS_OPEN, currentRound: 1.5 },
      { ...STATUS_OPEN, round: null },
      withRound({ round: "1x" }),
      withRound({ started: "true" }),
      withRound({ ended: 0 }),
      withRound({ status: 1 }),
      withRound({ ended: undefined }),
    ]
    for (const body of bad) {
      assert.equal(parseArenaLiveRound(body), null, JSON.stringify(body))
      const { sector } = await live(7141, { "/arena/normie/7141": ok(ZULO), "/arena/status": ok(body) })
      assert.equal(sector.status_text, "Building a record: 1 round played", JSON.stringify(body))
    }
  })
  it("parseArenaLiveRound reads the live response", () => {
    assert.deepEqual(parseArenaLiveRound(STATUS_OPEN), { current: 1, open: true })
    assert.deepEqual(parseArenaLiveRound(withRound({ ended: true })), { current: 1, open: false })
    assert.deepEqual(parseArenaLiveRound(withRound({ started: false })), { current: 1, open: false })
  })
  it("of the status response's money fields only the current round's `pool` is read; every other one throws if touched", async () => {
    // Replaces "prize and pool fields are never read" (AGENTS.md "Numbers yes, advice never", 2026-11-18).
    const body: Record<string, unknown> = JSON.parse(JSON.stringify(STATUS_FULL))
    const round = body.round as Record<string, unknown>
    const totals = body.totals as Record<string, unknown>
    const guarded: Array<[Record<string, unknown>, string]> = [
      [body, "prizes"], [body, "pool"], [body, "prizePool"], [body, "cumulative"], [body, "totals"],
      [round, "prizes"], [round, "sponsorship"], [round, "fees"], [round, "paid"], [round, "unpaid"], [round, "refunds"], [round, "price"], [round, "rolled"], [round, "rolledIn"], [round, "migrated"], [round, "cumulative"],
      [totals, "balances"], [totals, "pools"], [totals, "prizes"], [totals, "refunds"], [totals, "pixelsCharged"],
    ]
    for (const [obj, key] of guarded) Object.defineProperty(obj, key, { enumerable: false, get() { throw new Error(`read ${key}`) } })
    const { sector } = await live(7141, { "/arena/normie/7141": ok(ZULO), "/arena/status": ok(body) })
    assert.equal(sector.status_text, "Playing Round 1 now: 1 round counted so far")
    assert.equal(sector.round_pool?.amount, 200)
    const { round_pool: _pool, ...rest } = sector
    assert.doesNotMatch(wording(rest), /prize|pool|payout|sponsor/i, "outside the pool block the sector has no money wording")
  })
  it("the trimmed status fixture (no pool field) gives no pool block and no money wording at all", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok(ZULO), "/arena/status": ok(STATUS_OPEN) })
    assert.equal(sector.round_pool, undefined)
    assert.doesNotMatch(wording(sector), /prize|pool|payout|sponsor/i)
  })
})

describe("registered or entered but no round counted yet (synthetic)", () => {
  it("registered and waiting for a seat (not in the current round, zero rounds): Registered, not 'Not entered'", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok(REGISTERED_WAITING), "/arena/status": "throws" })
    assert.equal(sector.status, "entered")
    assert.equal(sector.status_text, "Registered. It plays from Round 1. It hasn't played a round yet, so there's no record")
    assert.equal(sector.watch_url, "https://arena.normies.art/world/pixel?follow=7141")
    assert.deepEqual({ v: sector.entry?.entered.value, l: sector.entry?.entered.label }, { v: true, l: "verified" })
    for (const f of stateFields(sector.record)) assert.equal(f.pending_reason, "no rounds played yet")
  })
  it("in the current round with zero rounds played and not registered: Entered", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok({ ...ENTERED_NOT_PLAYED, registered: false }), "/arena/status": "throws" })
    assert.equal(sector.status_text, "Entered. It hasn't played a round yet, so there's no record")
  })
  it("registered while round 1 was open (registeredRound 1): plays from Round 2, per llms.txt", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok({ ...REGISTERED_WAITING, registeredRound: 1 }), "/arena/status": ok(STATUS_OPEN) })
    assert.equal(sector.status_text, "Registered. It plays from Round 2. It hasn't played a round yet, so there's no record")
  })
  it("in the current round with zero rounds played: no record, no line position", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok(ENTERED_NOT_PLAYED), "/arena/status": "throws" })
    assert.equal(sector.status, "entered")
    assert.equal(sector.status_text, "Registered. It plays from Round 1. It hasn't played a round yet, so there's no record")
    assert.equal(sector.entry?.line_position.pending_reason, NOT_IN_OFFICIAL_DATA)
    for (const [name, f] of Object.entries(sector.record)) if (name !== "pixels_net") assert.equal(f.pending_reason, "no rounds played yet", name)
    assert.doesNotMatch(JSON.stringify(sector), /line position|in line|place \d/i)
  })
})

describe("Normie not entered (synthetic, live shape)", () => {
  it("says not entered, with pending fields", async () => {
    const { sector, asked } = await live(4242, { "/arena/normie/4242": ok(NOT_ENTERED), "/arena/status": ok(STATUS) })
    assert.equal(sector.status, "not_entered")
    assert.equal(sector.status_text, "Not entered in Arena")
    assert.equal(sector.watch_url, undefined, "no watch link for a Normie that isn't in the Arena")
    assert.equal(sector.profile_url, undefined)
    assert.equal(sector.skin_image_url, undefined)
    assert.equal(sector.entry?.entered.value, false)
    assert.equal(sector.entry?.entered.label, "verified")
    assert.equal(sector.entry?.line_position.pending_reason, NOT_IN_OFFICIAL_DATA)
    for (const f of stateFields(sector.record)) assert.equal(f.pending_reason, "not entered in Arena")
    assert.equal(sector.rank.ranked, false)
    assert.deepEqual(asked.slice(0, 1), ["/arena/normie/4242"])
  })
})

describe("404: the official endpoint is not there (not configured)", () => {
  it("pending with a reason, never a record", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": { status: 404, body: null } })
    assert.equal(sector.status, "source_pending")
    assert.equal(sector.status_text, "Arena is live; the official Arena data isn't available here yet")
    for (const f of stateFields(sector.record)) {
      assert.equal(f.value, null)
      assert.equal(f.pending_reason, "official Arena data not available")
    }
    assert.equal(sector.entry?.entered.value, null)
  })
  it("the adapter reports it as not_configured", async () => {
    await assert.rejects(api({ "/arena/normie/7141": { status: 404, body: null } }).source.load(7141), (e: unknown) => e instanceof ArenaSourceError && e.kind === "not_configured")
  })
})

describe("fetch failure", () => {
  const cases: Array<[string, Reply]> = [
    ["the request throws (timeout, connection refused)", "throws"],
    ["the API answers 500", { status: 500, body: { error: "boom" } }],
    ["the API answers 400", { status: 400, body: fixture("arena-normie-invalid-id") }],
    ["the body isn't the expected shape", ok({ hello: "world" })],
    ["the body is for another Normie", ok({ ...ZULO, tokenId: "7142" })],
    ["a count is not a whole number", ok({ ...ZULO, roundsPlayed: "many" })],
    ["wins exceed rounds played", ok({ ...ZULO, roundsPlayed: 1, wins: 2 })],
    ["registered is not a boolean", ok({ ...ZULO, registered: "true" })],
    ["inCurrentRound is missing", ok({ ...ZULO, inCurrentRound: undefined })],
    ["lastRound is missing after rounds were played", ok({ ...ZULO, lastRound: null })],
    ["the old launch-weekend shape (inLine, ticket, position)", ok(ZULO_V1)],
    ["the body is null", ok(null)],
  ]
  for (const [what, reply] of cases) {
    it(`${what}: unavailable, never numbers`, async () => {
      const { sector } = await live(7141, { "/arena/normie/7141": reply, "/arena/status": ok(STATUS) })
      assert.equal(sector.status, "source_pending")
      assert.equal(sector.status_text, "Arena data is unavailable right now")
      for (const f of stateFields(sector.record)) {
        assert.equal(f.value, null)
        assert.equal(f.label, "pending")
        assert.equal(f.pending_reason, "Arena source unavailable")
      }
    })
  }
  it("a token id outside 0–9999 is never sent to the API", async () => {
    const a = api({})
    for (const bad of [-1, 10000, 1.5, Number.NaN]) await assert.rejects(a.source.load(bad), ArenaSourceError)
    assert.deepEqual(a.asked, [])
  })
})

describe("parsers", () => {
  it("parseArenaNormie reads the live response; line, position and needs-funds are null, never inferred", () => {
    assert.deepEqual(parseArenaNormie(ZULO, 7141), { entered: true, registered: true, in_line: null, position: null, needs_funds: null, rounds_played: 1, wins: 0, last_round: 1, block: 26421529, state: "active", registered_round: 0, agent_id: 32626, skins: 1, pixels_won: 0 })
    assert.deepEqual(parseArenaNormie(NOT_ENTERED, 4242), { entered: false, registered: false, in_line: null, position: null, needs_funds: null, rounds_played: 0, wins: 0, last_round: null, block: 26421529, state: "unregistered", registered_round: 0, agent_id: null, skins: 0, pixels_won: 0 })
    assert.equal(parseArenaNormie(REGISTERED_WAITING, 7141)?.entered, true)
  })
  it("whole numbers may be strings or numbers", () => {
    assert.equal(parseArenaNormie({ ...ZULO, roundsPlayed: "3", wins: 2, lastRound: "4" }, 7141)?.rounds_played, 3)
    assert.equal(parseArenaNormie({ ...ZULO, roundsPlayed: 1.5 }, 7141), null)
    assert.equal(parseArenaNormie({ ...ZULO, wins: -1 }, 7141), null)
  })
  it("the old launch-weekend shape is refused, not half-read", () => {
    assert.equal(parseArenaNormie(ZULO_V1, 7141), null)
    assert.equal(parseArenaNormie(NOT_ENTERED_V1, 4242), null)
  })
  it("wins greater than rounds played is refused", () => {
    assert.equal(parseArenaNormie({ ...ZULO, roundsPlayed: 1, wins: 2 }, 7141), null)
  })
  it("state, registeredRound, agentId and skins: read when well-typed, unknown (null) otherwise, never failing the parse", () => {
    const odd = parseArenaNormie({ ...ZULO, state: "sleeping", registeredRound: "soon", agentId: { id: 1 }, skins: -2 }, 7141)
    assert.ok(odd)
    assert.deepEqual([odd.state, odd.registered_round, odd.agent_id, odd.skins], [null, null, null, null])
    for (const state of ["unregistered", "active", "short", "cleared"]) assert.equal(parseArenaNormie({ ...ZULO, state }, 7141)?.state, state)
  })
  it("no skin picture unless the official data counts at least one skin; the profile link still shows", async () => {
    for (const skins of [0, null, "x"]) {
      const { sector } = await live(7141, { "/arena/normie/7141": ok({ ...ZULO, skins }) })
      assert.equal(sector.skin_image_url, undefined, String(skins))
      assert.equal(sector.profile_url, "https://arena.normies.art/world/normie/7141")
    }
  })
  it("burned=true parses like any other answer (the flag isn't used)", () => {
    assert.deepEqual(parseArenaNormie({ ...ZULO, burned: true }, 7141), parseArenaNormie(ZULO, 7141))
  })
  it("parseAnyRoundStarted", () => {
    assert.equal(parseAnyRoundStarted({ currentRound: 1, totals: { roundsStarted: 1 } }), true)
    assert.equal(parseAnyRoundStarted({ currentRound: 0, totals: { roundsStarted: 0 } }), false)
    assert.equal(parseAnyRoundStarted({}), null)
    assert.equal(parseAnyRoundStarted(null), null)
  })
})

describe("the card and the wiring", () => {
  it("one official adapter is registered, reading through the polite Arena client (lib/arena-api.ts)", () => {
    assert.equal(ARENA_SOURCES.length, 1)
    assert.equal(ARENA_SOURCES[0].kind, "official_api")
    assert.equal(ARENA_SOURCES[0].ref(7141), "GET /arena/normie/7141")
    const src = readFileSync("lib/record-card/arena.ts", "utf8")
    assert.match(src, /const r = await arenaGet\(path\)/)
    assert.doesNotMatch(src, /fetchWithTimeout|fetch\(/, "no direct fetch: every read goes through the polite client")
    assert.doesNotMatch(src, /method: "(POST|PUT|PATCH|DELETE)"|writeContract|sendTransaction|signTypedData/)
  })
  it("while Arena is not LIVE nothing is called", async () => {
    const a = api({ "/arena/normie/7141": ok(ZULO) })
    const s = await loadArenaSector(7141, NOW, { status: "COMING_SOON", sources: [a.source] })
    assert.equal(s.status, "not_live")
    assert.deepEqual(a.asked, [])
  })
  it("the record card for Zulo shows the live record with no line position and no invented numbers", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok(ZULO) })
    const inputs: RecordCardInputs = {
      tokenId: 7141,
      now: NOW,
      binding: { agentId: "32626", timestamp: "1778887079", blockNumber: "25103790" },
      identity: { name: "Zulo", type: "Human" },
      canvas: { actionPoints: 12, level: 2 },
      owner: { owner: "0x1111111111111111111111111111111111111111" },
      zombie: { info: { isZombie: false } },
      pulse: null,
      chatRatings: null,
      arena: sector,
    }
    const card = buildRecordCard(inputs)
    assert.equal(card.card_status, "unranked")
    assert.equal(card.sectors.arena.status, "unranked")
    assert.equal(card.sectors.arena.status_text, "Building a record: 1 round played")
    assert.equal(card.sectors.arena.record.matches.value, 1)
    assert.equal(card.sectors.arena.record.wins.value, 0)
    assert.doesNotMatch(JSON.stringify(card.sectors.arena), /line position|353/)
  })
})

describe("the current round's pool total, as officially reported (AGENTS.md: numbers yes, advice never)", () => {
  it("the real status response: Round 1 is open and its pool is 200", () => {
    const round = STATUS_FULL.round as Record<string, unknown>
    assert.deepEqual([STATUS_FULL.currentRound, round.round, round.started, round.ended, round.pool], [1, 1, true, false, "200"])
    assert.deepEqual(parseArenaRoundPool(STATUS_FULL), { round: 1, amount: 200 })
    assert.doesNotMatch(JSON.stringify(STATUS_FULL), /0x(?!0{64})[0-9a-fA-F]{64}/, "the fixture's tx hash is zeroed")
  })
  it("Zulo's card carries the pool block with Ryan's label, the unit, the source, the official link and the read time", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok(ZULO), "/arena/status": ok(STATUS_FULL) })
    assert.deepEqual(sector.round_pool, {
      round: 1,
      amount: 200,
      unit: "#PIXEL",
      text: "Current round pool: 200 #PIXEL (sponsorship plus entry fees, as reported by api.normies.art, as of Tue, 17 Nov 2026 00:00:00 UTC; can change until the round ends)",
      note: "The whole round's pool as officially reported, not any one Normie's.",
      source: { kind: "official_api", ref: "GET /arena/status → round.pool", label: "Official Arena data (api.normies.art)", url: "https://api.normies.art/arena/status" },
      as_of: NOW,
    })
  })
  it("'can change until the round ends' is said once (in the label's brackets), not again in the note", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok(ZULO), "/arena/status": ok(STATUS_FULL) })
    const shown = `${sector.round_pool?.text}. ${sector.round_pool?.note}`
    assert.equal((shown.match(/can change until the round ends/gi) ?? []).length, 1)
  })
  it("it costs no extra request: still one /arena/status read per card", async () => {
    const { asked } = await live(7141, { "/arena/normie/7141": ok(ZULO), "/arena/status": ok(STATUS_FULL) })
    assert.equal(asked.filter((p) => p === "/arena/status").length, 1)
  })
  it("the pool is never called a prize or a jackpot, and is never divided, projected or converted", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok(ZULO), "/arena/status": ok(STATUS_FULL) })
    const text = JSON.stringify(sector.round_pool)
    assert.doesNotMatch(text, /prize|jackpot|payout|winnings|per Normie|each|share|\bETH\b|\bUSD\b|\$|projected|estimated|expected|if it ended|\bROI\b|per week/i)
    assert.deepEqual(Object.keys(sector.round_pool ?? {}).sort(), ["amount", "as_of", "note", "round", "source", "text", "unit"])
  })
  it("no pool unless the current round is open: ended, not started, cancelled or a different round gives none", () => {
    for (const over of [{ ended: true }, { started: false }, { cancelled: true }, { round: 2 }, { ended: null }, { started: "true" }]) {
      assert.equal(parseArenaRoundPool(withFullRound(over)), null, JSON.stringify(over))
    }
    assert.equal(parseArenaRoundPool({ ...STATUS_FULL, currentRound: 2 }), null)
  })
  it("strict on the amount: a whole number or digits only; anything else shows no pool, never zero", () => {
    assert.deepEqual(parseArenaRoundPool(withFullRound({ pool: 350 })), { round: 1, amount: 350 })
    assert.deepEqual(parseArenaRoundPool(withFullRound({ pool: "0" })), { round: 1, amount: 0 })
    for (const pool of ["200.5", "2e2", "-200", " 200", "200 PIXEL", "", null, undefined, 1.5, -1, true, {}, []]) {
      assert.equal(parseArenaRoundPool(withFullRound({ pool })), null, String(pool))
    }
    for (const bad of [null, [], "x", { currentRound: 1 }, { currentRound: 1, round: [] }]) assert.equal(parseArenaRoundPool(bad), null)
  })
  it("a failed status read means no pool block; the card still builds", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok(ZULO) })
    assert.equal(sector.round_pool, undefined)
    assert.equal(sector.record.matches.value, 1)
  })
  it("synthetic: a Normie that isn't entered gets no pool block", async () => {
    const { sector } = await live(4242, { "/arena/normie/4242": ok(NOT_ENTERED), "/arena/status": ok(STATUS_FULL) })
    assert.equal(sector.status, "not_entered")
    assert.equal(sector.round_pool, undefined)
  })
  it("the record page shows the label, the note and the official link, and nothing else about money", () => {
    const page = readFileSync("app/record/[tokenId]/page.tsx", "utf8")
    const start = page.indexOf("{arena.round_pool && (")
    const block = page.slice(start, page.indexOf("{arena.live && (", start))
    assert.ok(start > 0 && block.length > 100)
    assert.ok(block.includes("{arena.round_pool.text}. {arena.round_pool.note}"))
    assert.ok(block.includes("href={arena.round_pool.source.url}"))
    assert.ok(block.includes("Don&apos;t take our word for it"))
    assert.doesNotMatch(block, /prize|jackpot|payout|winnings|share|\bETH\b|\bUSD\b|enter|top up|worth/i)
  })
})

describe("no net figure: pixels_net is retired and prize_won replaces it (Ryan, 2026-11-18)", () => {
  const RETIRED = "Replaced by prize_won. NCH does not show net figures."
  it("pixels_net is always null, whatever the source data says", async () => {
    const rich = { ...ZULO, roundsPlayed: 30, lastRound: 30, wins: 12, pixelsWon: "987654", pixelsCharged: "123456", pixelsRefunded: "55555", balance: "44444", deposited: "33333", withdrawn: "22222" }
    const cases: Array<[string, Promise<{ sector: Awaited<ReturnType<typeof loadArenaSector>> }>]> = [
      ["played, with big amounts on every money field", live(7141, { "/arena/normie/7141": ok(rich), "/arena/status": ok(STATUS_FULL) })],
      ["played", live(7141, { "/arena/normie/7141": ok(ZULO), "/arena/status": ok(STATUS_FULL) })],
      ["registered, no round yet", live(7141, { "/arena/normie/7141": ok(REGISTERED_WAITING), "/arena/status": ok(STATUS_OPEN) })],
      ["not entered", live(4242, { "/arena/normie/4242": ok(NOT_ENTERED), "/arena/status": ok(STATUS_OPEN) })],
      ["couldn't read", live(7141, {})],
      ["no official entry (404)", live(7141, { "/arena/normie/7141": { status: 404, body: null } })],
    ]
    for (const [name, run] of cases) {
      const { sector } = await run
      assert.deepEqual({ v: sector.record.pixels_net.value, l: sector.record.pixels_net.label, r: sector.record.pixels_net.pending_reason }, { v: null, l: "pending", r: RETIRED }, name)
    }
    const notLive = await loadArenaSector(7141, NOW, { status: "COMING_SOON" })
    assert.deepEqual([notLive.record.pixels_net.value, notLive.record.pixels_net.pending_reason], [null, RETIRED], "Arena not LIVE")
  })
  it("no net is worked out anywhere: the amounts never reach the sector, and prize_won has no value when the round list wasn't read", async () => {
    const rich = { ...ZULO, pixelsWon: "987654", pixelsCharged: "123456", pixelsRefunded: "55555" }
    const { sector } = await live(7141, { "/arena/normie/7141": ok(rich), "/arena/status": ok(STATUS_FULL) })
    const text = JSON.stringify(sector)
    for (const n of ["987654", "123456", "55555", "864198", "919753"]) assert.equal(text.includes(n), false, n) // incl. won − charged, and with refunds
    assert.deepEqual([sector.record.prize_won?.value, sector.record.prize_won?.label, sector.record.prize_won?.pending_reason], [null, "pending", "the round list couldn't be read in full, so the total isn't shown"])
  })
  it("every sector state carries prize_won, pending with that state's reason", async () => {
    const notEntered = (await live(4242, { "/arena/normie/4242": ok(NOT_ENTERED), "/arena/status": ok(STATUS_OPEN) })).sector
    assert.deepEqual([notEntered.record.prize_won?.value, notEntered.record.prize_won?.pending_reason], [null, "not entered in Arena"])
    const down = (await live(7141, {})).sector
    assert.deepEqual([down.record.prize_won?.value, down.record.prize_won?.pending_reason], [null, "Arena source unavailable"])
  })
  it("the page shows 'Prize won' and never 'Net pixels', a net, or a fee beside it", () => {
    const page = readFileSync("app/record/[tokenId]/page.tsx", "utf8")
    assert.ok(page.includes('label="Prize won"'))
    assert.ok(page.includes("value={show(arena.record.prize_won, (n) => `${n} #PIXEL`)}"))
    assert.ok(page.includes('note={note(arena.record.prize_won) ?? "Prizes credited in ended rounds, as officially reported"}'))
    assert.doesNotMatch(page, /Net pixels|pixels_net|\bnet\b/i)
    const start = page.indexOf('aria-labelledby="rc-arena"')
    const grid = page.slice(start, page.indexOf("</StatGrid>", start))
    assert.doesNotMatch(grid, /\bfee|charged|paid in|cost|profit|return/i, "no fee or returns wording in the Arena record stats")
  })
})

describe("Prize won: the sum of settled prizes, cross-checked (real responses read 2026-12-13)", () => {
  const STATUS_ENDED = fixture("arena-status-2026-12-13-round3-ended")
  const ONE = fixture("arena-normie-1-2026-12-13") as Record<string, unknown>
  const ONE_ROUNDS = fixture("arena-normie-1-rounds-3-ended") as { rounds: Record<string, unknown>[] }
  const ZULO_NOW = fixture("arena-normie-7141-2026-12-13") as Record<string, unknown>
  const ZULO_ROUNDS = fixture("arena-normie-7141-rounds-3-ended")
  const winner = (over: Record<string, Reply> = {}) => live(1, { "/arena/normie/1": ok(ONE), "/arena/status": ok(STATUS_ENDED), "/arena/normie/1/rounds": ok(ONE_ROUNDS), ...over })

  it("#1: 14 #PIXEL, verified, with its source, the official link and the read time", async () => {
    const { sector } = await winner()
    assert.deepEqual(sector.record.prize_won, {
      value: 14,
      label: "verified",
      unit: "#PIXEL",
      source: { kind: "official_api", ref: "GET /arena/normie/1/rounds → prize, summed over ended rounds (equals GET /arena/normie/1 → pixelsWon)" },
      source_url: "https://api.normies.art/arena/normie/1/rounds",
      as_of: NOW,
      source_block: sector.record.matches.source_block,
    })
    assert.deepEqual(sector.round_history?.rounds.map((r) => r.text), ["Won 8 #PIXEL", "Won 3 #PIXEL", "Won 3 #PIXEL"])
    assert.equal(sector.status_text, "Building a record: 3 rounds played")
  })
  it("#7141: played three rounds, won no prize: 0, verified, not blank", async () => {
    const { sector } = await live(7141, { "/arena/normie/7141": ok(ZULO_NOW), "/arena/status": ok(STATUS_ENDED), "/arena/normie/7141/rounds": ok(ZULO_ROUNDS) })
    assert.deepEqual([sector.record.prize_won?.value, sector.record.prize_won?.label], [0, "verified"])
    assert.deepEqual(sector.round_history?.rounds.map((r) => r.text), ["Played", "Played", "Played"])
    assert.equal(sector.round_pool, undefined, "no round is open, so there is no pool line")
  })
  it("no net, ever: pixels_net stays null and nothing is subtracted, though #1 was charged a fee in Round 3", async () => {
    assert.deepEqual([ONE.pixelsWon, ONE.pixelsCharged], ["14", "1"])
    const { sector } = await winner()
    assert.deepEqual([sector.record.pixels_net.value, sector.record.pixels_net.pending_reason], [null, "Replaced by prize_won. NCH does not show net figures."])
    assert.equal(sector.record.prize_won?.value, 14, "the prize total, not 13")
    assert.doesNotMatch(JSON.stringify(sector).replace(/pixels_net|net figures/g, ""), /charged|\bfee|\bnet\b|profit|payout|order/i)
  })
  it("the total is shown only when the per-round prizes add up to the official pixelsWon", async () => {
    const { sector } = await winner({ "/arena/normie/1": ok({ ...ONE, pixelsWon: "15" }) })
    assert.deepEqual([sector.record.prize_won?.value, sector.record.prize_won?.label, sector.record.prize_won?.pending_reason], [null, "pending", "the official per-round prizes and the official total don't agree right now, so no total is shown"])
    assert.deepEqual(sector.round_history?.rounds.map((r) => r.prize), [8, 3, 3], "the per-round prizes are still shown")
    for (const pixelsWon of ["14.0", null, undefined, -14, "lots"]) {
      const bad = await winner({ "/arena/normie/1": ok({ ...ONE, pixelsWon }) })
      assert.equal(bad.sector.record.prize_won?.value, null, String(pixelsWon))
    }
  })
  it("no total when the round list couldn't be read, is incomplete, or has an unreadable round", async () => {
    const reason = "the round list couldn't be read in full, so the total isn't shown"
    const cases: Array<Record<string, Reply>> = [
      { "/arena/normie/1/rounds": "throws" },
      { "/arena/normie/1/rounds": { status: 500, body: null } },
      { "/arena/normie/1/rounds": ok({ ...ONE_ROUNDS, rounds: [{ ...ONE_ROUNDS.rounds[0], status: "settling" }, ...ONE_ROUNDS.rounds.slice(1)] }) },
    ]
    for (const over of cases) {
      const { sector } = await winner(over)
      assert.deepEqual([sector.record.prize_won?.value, sector.record.prize_won?.pending_reason], [null, reason])
    }
  })
  it("synthetic: while a round is open the total counts ended rounds only", async () => {
    const open = { ...ONE_ROUNDS.rounds[0], round: 4, status: "open", prize: "99", payoutOrder: 1 }
    const { sector } = await winner({ "/arena/normie/1/rounds": ok({ ...ONE_ROUNDS, rounds: [open, ...ONE_ROUNDS.rounds] }) })
    assert.equal(sector.record.prize_won?.value, 14)
    assert.equal(sector.round_history?.rounds[0].text, "Round in progress")
    assert.doesNotMatch(JSON.stringify(sector), /99/)
  })
  it("the page shows the total in #PIXEL and each round's prize, with the official link, and no payout order or fee", () => {
    const source = readFileSync("components/arena-round-history.tsx", "utf8")
    // Without its doc comment, which names the things that are never shown.
    const list = source.split("\n").filter((l) => !/^\s*(\/\*\*|\*)/.test(l)).join("\n")
    assert.ok(list.includes("check the official round list"))
    assert.ok(list.includes("https://api.normies.art/arena/normie/${tokenId}/rounds"))
    assert.doesNotMatch(list, /payoutOrder|payout order|charged|\bfee|\bnet\b/i)
    const page = readFileSync("app/record/[tokenId]/page.tsx", "utf8")
    assert.doesNotMatch(page, /payoutOrder|payout order|pixelsCharged|\bnet\b/i)
  })
})
