// Arena rank step 2: the trust gate, its table rows and the cron job (Claude, 2026-12-13). Everything here is synthetic:
// no agent has reached the ranking minimum yet, and the job has not run against live data in this test.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { describe, it } from "node:test"

import { GATE_CLEAN_OWNERSHIP, GATE_REGISTERED } from "@/lib/record-card/build"

import type { ArenaRecordsRead } from "./core"
import { ARENA_GATE_BATCH, ARENA_GATE_MAX_AGE_DAYS, gateChecks, gateRowFor, gateView, parseGateRow, planGateBatch, type GateCheck, type GateRow } from "./gate"
import { checkAgentGate } from "./gate-check"
import { ARENA_GATE_TIME_BUDGET_MS, runArenaGateCron, type GateCronDeps } from "./gate-cron"

const NOW = new Date("2026-12-13T12:00:00.000Z")
const stored = (tokenId: number, over: Partial<GateRow> = {}): GateRow => ({
  token_id: tokenId, agent_id: 500 + tokenId, registered: true, clean_ownership: true, readable: true, first_round_at: "2026-11-16T19:00:00.000Z", checked_at: "2026-12-13T00:00:00.000Z", ...over,
})
const rowsOf = (...rows: GateRow[]) => new Map(rows.map((r) => [r.token_id, r]))
const code = (file: string) => readFileSync(file, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n")

describe("the gate is the two Pulse checks, never a level", () => {
  it("reads exactly the two breakdown lines the record card's gate uses", () => {
    assert.deepEqual(gateChecks([GATE_REGISTERED, GATE_CLEAN_OWNERSHIP, "Active in the Hive"]), { registered: true, clean_ownership: true })
    assert.deepEqual(gateChecks([GATE_REGISTERED]), { registered: true, clean_ownership: false })
    assert.deepEqual(gateChecks(["Active in the Hive", "Trending on NCH"]), { registered: false, clean_ownership: false })
  })
  it("no gate code reads a Pulse level or popularity", () => {
    for (const f of ["gate.ts", "gate-check.ts", "gate-cron.ts", "gate-db.ts"]) assert.doesNotMatch(code(`lib/arena-rank/${f}`), /pulse_level|pulseLevel|\.level\b|trending|callers/i, f)
  })
  it("a Pulse check that couldn't be read is 'couldn't read', never a fail; the first-round date still comes through", async () => {
    const rounds = { tokenId: "7", rounds: [{ round: 1, status: "ended", played: true, timestamp: "1794942000" }], hasMore: false }
    const get = async () => ({ status: 200, body: rounds })
    const failing = await checkAgentGate(7, get, async () => ({ ok: false }))
    assert.equal(failing.gate, null)
    assert.equal(failing.first_round_at, new Date(1794942000 * 1000).toISOString())
    assert.equal((await checkAgentGate(7, get, async () => { throw new Error("rpc down") })).gate, null)
    const good = await checkAgentGate(7, async () => { throw new Error("arena down") }, async () => ({ ok: true, data: { breakdown: [GATE_REGISTERED, GATE_CLEAN_OWNERSHIP] } }))
    assert.deepEqual(good, { gate: { registered: true, clean_ownership: true }, first_round_at: null })
  })
})

describe("what the page says about one stored result", () => {
  it("five different states; only 'passed' can rank", () => {
    const views = [
      gateView(stored(1), NOW),
      gateView(stored(1, { registered: false }), NOW),
      gateView(stored(1, { readable: false, registered: null, clean_ownership: null }), NOW),
      gateView(stored(1, { checked_at: "2026-12-01T00:00:00.000Z" }), NOW),
      gateView(undefined, NOW),
    ]
    assert.deepEqual(views.map((v) => v.status), ["passed", "not_passed", "unreadable", "stale", "not_checked"])
    assert.equal(new Set(views.map((v) => v.text)).size, 5)
    assert.deepEqual(views.map((v) => v.checked_at !== null), [true, true, true, true, false], "every stored result carries when it was checked")
  })
  it("a pass counts through day 7 and not after; a time in the future doesn't count", () => {
    assert.equal(ARENA_GATE_MAX_AGE_DAYS, 7)
    assert.equal(gateView(stored(1, { checked_at: "2026-12-06T12:00:00.000Z" }), NOW).status, "passed")
    assert.equal(gateView(stored(1, { checked_at: "2026-12-06T11:59:59.000Z" }), NOW).status, "stale")
    assert.equal(gateView(stored(1, { checked_at: "2026-12-20T00:00:00.000Z" }), NOW).status, "stale")
  })
})

describe("parseGateRow is strict", () => {
  const raw = { token_id: 7, agent_id: 32626, registered: true, clean_ownership: false, readable: true, first_round_at: "2026-11-16T19:00:00+00:00", checked_at: "2026-12-13T00:00:00+00:00" }
  it("reads the stored shape and normalises its times", () => {
    assert.deepEqual(parseGateRow(raw), { ...raw, first_round_at: "2026-11-16T19:00:00.000Z", checked_at: "2026-12-13T00:00:00.000Z" })
    assert.deepEqual(parseGateRow({ ...raw, readable: false, registered: null, clean_ownership: null, first_round_at: null })?.first_round_at, null)
  })
  it("anything else is dropped, never guessed", () => {
    const bad: unknown[] = [null, [], "row", { ...raw, token_id: "7" }, { ...raw, token_id: 10000 }, { ...raw, readable: "true" }, { ...raw, registered: "yes" }, { ...raw, registered: null }, { ...raw, checked_at: "yesterday" }, { ...raw, checked_at: null }, { ...raw, readable: false }]
    for (const b of bad) assert.equal(parseGateRow(b), null, JSON.stringify(b))
  })
})

describe("which agents a run checks, and what it stores", () => {
  it("never-checked agents first, then the oldest; capped; only listed agents", () => {
    assert.equal(ARENA_GATE_BATCH, 20)
    const rows = rowsOf(stored(1, { checked_at: "2026-12-12T00:00:00.000Z" }), stored(2, { checked_at: "2026-12-10T00:00:00.000Z" }), stored(99))
    assert.deepEqual(planGateBatch([1, 2, 3, 4, 3], rows, 3), [3, 4, 2])
    assert.deepEqual(planGateBatch([1, 2, 3, 4], rows, 10), [3, 4, 2, 1])
    assert.deepEqual(planGateBatch([1, 2], rows, 0), [])
  })
  it("a readable check is stored with its time", () => {
    const row = gateRowFor(7, 32626, { gate: { registered: true, clean_ownership: false }, first_round_at: "2026-11-16T19:00:00.000Z" }, undefined, NOW)
    assert.deepEqual(row, { token_id: 7, agent_id: 32626, registered: true, clean_ownership: false, readable: true, first_round_at: "2026-11-16T19:00:00.000Z", checked_at: NOW.toISOString() })
  })
  it("a check that couldn't be read never replaces a readable result; with none, it is stored as 'couldn't read', not as a fail", () => {
    const unread: GateCheck = { gate: null, first_round_at: null }
    assert.equal(gateRowFor(7, 1, unread, stored(7), NOW), null)
    const row = gateRowFor(7, 1, unread, undefined, NOW)
    assert.deepEqual([row?.readable, row?.registered, row?.clean_ownership], [false, null, null])
    assert.equal(gateRowFor(7, 1, unread, stored(7, { readable: false, registered: null, clean_ownership: null }), NOW)?.checked_at, NOW.toISOString())
  })
  it("the first-round date never moves later, and is kept when a later read doesn't give one", () => {
    const pass = { registered: true, clean_ownership: true }
    assert.equal(gateRowFor(7, 1, { gate: pass, first_round_at: null }, stored(7), NOW)?.first_round_at, "2026-11-16T19:00:00.000Z")
    assert.equal(gateRowFor(7, 1, { gate: pass, first_round_at: "2026-11-30T19:00:00.000Z" }, stored(7), NOW)?.first_round_at, "2026-11-16T19:00:00.000Z")
    assert.equal(gateRowFor(7, 1, { gate: pass, first_round_at: "2026-11-01T19:00:00.000Z" }, stored(7), NOW)?.first_round_at, "2026-11-01T19:00:00.000Z")
  })
})

describe("the cron job", () => {
  const SECRET = "test-cron-secret"
  const AUTH = `Bearer ${SECRET}`
  const records: ArenaRecordsRead = {
    kind: "ok", pages: 1, complete: true,
    rows: [1, 2, 3].map((tokenId) => ({ tokenId, agentId: 500 + tokenId, roundsPlayed: 3, wins: 0, lastRound: 3 })).concat([{ tokenId: 4, agentId: null as unknown as number, roundsPlayed: 3, wins: 0, lastRound: 3 }]),
  }
  function deps(over: Partial<GateCronDeps> = {}) {
    const log = { checked: [] as number[], written: [] as GateRow[], running: 0, maxRunning: 0 }
    const d: GateCronDeps = {
      readRecords: async () => records,
      readRows: async () => rowsOf(stored(1, { checked_at: "2026-12-01T00:00:00.000Z" })),
      checkAgent: async (id) => {
        log.running += 1
        log.maxRunning = Math.max(log.maxRunning, log.running)
        await new Promise((r) => setTimeout(r, 1))
        log.running -= 1
        log.checked.push(id)
        return { gate: { registered: true, clean_ownership: id !== 3 }, first_round_at: "2026-11-16T19:00:00.000Z" }
      },
      writeRows: async (rows) => { log.written.push(...rows); return true },
      now: () => NOW,
      ...over,
    }
    return { d, log }
  }
  it("only the bearer secret starts it: no header, a wrong one, or no secret configured all get 401 and nothing is read", async () => {
    for (const [auth, secret] of [[null, SECRET], ["Bearer wrong", SECRET], [AUTH, undefined], ["Bearer ", ""], [SECRET, SECRET]] as [string | null, string | undefined][]) {
      let touched = false
      const { d } = deps({ readRecords: async () => { touched = true; return records } })
      const r = await runArenaGateCron(auth, secret, d)
      assert.deepEqual([r.status, r.body.ok, touched], [401, false, false])
    }
  })
  it("the route checks only isAuthorizedCron: the x-vercel-cron header is never read, and the answer is never cached", () => {
    const route = code("app/api/cron/arena-gate/route.ts")
    assert.ok(route.includes('runArenaGateCron(req.headers.get("authorization"), process.env.CRON_SECRET, ARENA_GATE_CRON_DEPS)'))
    assert.doesNotMatch(route + code("lib/arena-rank/gate-cron.ts"), /x-vercel-cron/i)
    assert.ok(code("lib/arena-rank/gate-cron.ts").includes("if (!isAuthorizedCron(authorization, cronSecret)) return { status: 401"))
    assert.ok(route.includes('"Cache-Control": "no-store"'))
    assert.doesNotMatch(route, /export async function (POST|PUT|PATCH|DELETE)/)
  })
  it("checks agents only (never a Normie without an agent), one after another, never-checked first, and stores each with its time", async () => {
    const { d, log } = deps()
    const r = await runArenaGateCron(AUTH, SECRET, d)
    assert.deepEqual(r, { status: 200, body: { ok: true, listed: 3, checked: 3, readable: 3, unreadable: 0, kept: 0, written: 3 } })
    assert.deepEqual(log.checked, [2, 3, 1])
    assert.equal(log.maxRunning, 1, "never in a burst")
    assert.deepEqual(log.written.map((w) => [w.token_id, w.agent_id, w.registered, w.clean_ownership, w.readable, w.checked_at]), [
      [2, 502, true, true, true, NOW.toISOString()],
      [3, 503, true, false, true, NOW.toISOString()],
      [1, 501, true, true, true, NOW.toISOString()],
    ])
  })
  it("the batch size caps a run", async () => {
    const { d, log } = deps({ batch: 2 })
    assert.equal((await runArenaGateCron(AUTH, SECRET, d)).body.checked, 2)
    assert.deepEqual(log.checked, [2, 3])
  })
  it("a check that fails or throws is counted as unreadable; an existing readable result is kept", async () => {
    const { d, log } = deps({ checkAgent: async (id) => { if (id === 2) throw new Error("rpc down: secret-detail"); return { gate: null, first_round_at: null } } })
    const r = await runArenaGateCron(AUTH, SECRET, d)
    assert.deepEqual(r.body, { ok: true, listed: 3, checked: 3, readable: 0, unreadable: 3, kept: 1, written: 2 })
    assert.deepEqual(log.written.map((w) => [w.token_id, w.readable, w.registered]), [[2, false, null], [3, false, null]])
    assert.doesNotMatch(JSON.stringify(r), /secret-detail/)
  })
  it("stops starting new checks when its time is up, and still writes what it has", async () => {
    assert.ok(ARENA_GATE_TIME_BUDGET_MS < 300_000, "inside the route's 300 s limit")
    let t = NOW.getTime()
    const { d, log } = deps({ now: () => new Date((t += 60_000)), budgetMs: 100_000 })
    const r = await runArenaGateCron(AUTH, SECRET, d)
    assert.equal(r.status, 200)
    assert.ok(log.checked.length >= 1 && log.checked.length < 3)
    assert.equal(log.written.length, log.checked.length)
  })
  it("couldn't read the records, couldn't read the table, couldn't write: 503 each, with no upstream text, and no checks without a table", async () => {
    const cases: Partial<GateCronDeps>[] = [
      { readRecords: async () => ({ kind: "unavailable" }) },
      { readRecords: async () => { throw new Error("upstream-secret-detail") } },
      { readRows: async () => null },
      { writeRows: async () => false },
    ]
    const seen: string[] = []
    for (const [i, over] of cases.entries()) {
      const { d, log } = deps(over)
      const r = await runArenaGateCron(AUTH, SECRET, d)
      assert.deepEqual([r.status, r.body.ok], [503, false])
      assert.doesNotMatch(JSON.stringify(r), /upstream-secret-detail/)
      if (i < 3) assert.deepEqual(log.checked, [])
      seen.push(r.body.error as string)
    }
    assert.equal(new Set(seen).size, 4)
  })
})

describe("the schedule, the table and the SQL file", () => {
  it("vercel.json runs the job every 12 hours", () => {
    const crons = (JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] }).crons
    assert.deepEqual(crons.filter((c) => c.path === "/api/cron/arena-gate"), [{ path: "/api/cron/arena-gate", schedule: "41 */12 * * *" }])
  })
  it("the SQL file says APPLIED with its date on line 1, locks the table down, and defines no function", () => {
    const sql = readFileSync("supabase/sql/2026-12-13-arena-rank-gate.sql", "utf8")
    assert.match(sql.split("\n")[0], /^-- APPLIED 2026-12-13/)
    for (const s of ["create table if not exists public.arena_rank_gate", "checked_at timestamptz not null", "enable row level security", "force row level security", "revoke all on table public.arena_rank_gate from anon, authenticated"]) assert.ok(sql.includes(s), s)
    const statements = sql.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n")
    assert.doesNotMatch(statements, /create (or replace )?function|security definer|create policy/i)
  })
  it("the table is read and written only with the server's private client", () => {
    const db = code("lib/arena-rank/gate-db.ts")
    assert.ok(db.includes("getPrivateDb("))
    assert.doesNotMatch(db, /NEXT_PUBLIC|anon/i)
  })
})
