// Arena skill rank, step 1 (Claude, 2026-11-17). Pure functions; the reads are in ./load.ts.
//
// Lists Arena agents from the official `GET /arena/records?sort=rounds` with their raw counts and applies the one ranking
// minimum (ARENA_RANK_MINIMUM in lib/record-card/arena.ts: rounds played AND days since the first round). Rules:
//   - A rank needs three things: the minimum rounds, the minimum days since the first round, and the Pulse trust gate
//     ("ERC-8004 registered" and "Clean ownership & delegation", never a level). The gate results and first-round dates
//     come from the `arena_rank_gate` table, filled by a cron job (./gate.ts, ./gate-cron.ts). No Pulse check is ever
//     made on a page view. A gate result that is missing, unreadable or stale ranks nobody.
//   - Rank order (Ryan, 2026-11-17): win rate (wins ÷ rounds played); ties go to more rounds played. Raw wins and
//     rounds beside every rank. Not total wins first, since that rewards playing more paid rounds.
//   - Agents only: a row is listed only when the official data gives it an `agentId` that is a whole number above zero.
//   - Raw counts (rounds played, wins) beside every Normie. No overall rank. `pulse_level` is never read or changed.
//   - No amounts: `pixelsWon` is never read. `owner` is never read either: this page shows no wallets.
//   - The list's order is not trusted: rows are sorted here.
//   - "Couldn't read" is kept apart from "not found" and "empty", and is never cached.
// Field names come from a real response: fixtures/arena-records-rounds.json (read 2026-11-17, trimmed to its first 5
// rows, owner addresses replaced). Every row seen so far has 1 round and an agent.

import { ARENA_RANK_MINIMUM } from "@/lib/record-card/arena"

import { ARENA_GATE_MAX_AGE_DAYS, GATE_TABLE_UNREADABLE, gateView, type GateRow, type GateView } from "./gate"

/** Most pages of `/arena/records?sort=rounds` read per cache window. */
export const ARENA_RANK_MAX_PAGES = 2
/** Shared cache for an answer that was read. "Couldn't read" is never cached. */
export const ARENA_RANK_CACHE_SECONDS = 60

export const ARENA_RANK_LABEL = "A track record, never a tip. DYOR."
export const ARENA_RANK_SOURCE_LABEL = "Official Arena data (api.normies.art)"
export const ARENA_RANK_REF = "GET /arena/records?sort=rounds"
export const ARENA_RANK_ORDER_TEXT =
  "Rank order: win rate (wins ÷ rounds played) for Normies past the minimum and the trust gate; ties go to more rounds played"

/** A whole number, or a string of digits only. Anything else is null. */
function wholeNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isInteger(v) && v >= 0 ? v : null
  if (typeof v === "string" && /^\d{1,15}$/.test(v)) return Number(v)
  return null
}

/** One row of the official records list. Counts only. `agentId` null = no agent in the official data. */
export type ArenaRecordRow = { tokenId: number; agentId: number | null; roundsPlayed: number; wins: number; lastRound: number | null }

function parseRow(raw: unknown): ArenaRecordRow | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const tokenId = wholeNumber(r.tokenId)
  if (tokenId === null || tokenId > 9999) return null
  const roundsPlayed = wholeNumber(r.roundsPlayed)
  const wins = wholeNumber(r.wins)
  if (roundsPlayed === null || wins === null || wins > roundsPlayed) return null
  let lastRound: number | null = null
  if (!(r.lastRound === null && roundsPlayed === 0)) {
    lastRound = wholeNumber(r.lastRound)
    if (lastRound === null) return null
  }
  // No agent has not been seen in real data; anything that isn't a whole number above zero is "no agent".
  const agent = wholeNumber(r.agentId)
  return { tokenId, agentId: agent !== null && agent > 0 ? agent : null, roundsPlayed, wins, lastRound }
}

/**
 * Parse one page of `GET /arena/records?sort=rounds`. Strict: `sort` must be "rounds", `normies` a list, `hasMore` a
 * boolean; every row needs a Normie number (0-9999) and whole-number rounds and wins (wins <= rounds); no Normie may
 * appear twice. Anything else is refused (null). `pixelsWon` and `owner` are never read.
 */
export function parseArenaRecords(raw: unknown): { rows: ArenaRecordRow[]; hasMore: boolean } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (r.sort !== "rounds" || !Array.isArray(r.normies) || typeof r.hasMore !== "boolean") return null
  const rows: ArenaRecordRow[] = []
  const seen = new Set<number>()
  for (const item of r.normies) {
    const row = parseRow(item)
    if (!row || seen.has(row.tokenId)) return null
    seen.add(row.tokenId)
    rows.push(row)
  }
  if (r.hasMore && rows.length === 0) return null
  return { rows, hasMore: r.hasMore }
}

export type ArenaRecordsRead = { kind: "ok"; rows: ArenaRecordRow[]; complete: boolean; pages: number } | { kind: "not_found" } | { kind: "unavailable" }

type Get = (path: string) => Promise<{ status: number; body: unknown }>

/**
 * Read the records list: the first page, then more by `offset` while the API says there are more, up to
 * ARENA_RANK_MAX_PAGES. If any page can't be read the whole answer is "unavailable": a part list is never shown as whole.
 */
export async function readArenaRecords(get: Get): Promise<ArenaRecordsRead> {
  const all: ArenaRecordRow[] = []
  const seen = new Set<number>()
  let hasMore = true
  let pages = 0
  for (; pages < ARENA_RANK_MAX_PAGES && hasMore; pages++) {
    const path = pages === 0 ? "/arena/records?sort=rounds" : `/arena/records?sort=rounds&offset=${all.length}`
    let res: { status: number; body: unknown }
    try {
      res = await get(path)
    } catch {
      return { kind: "unavailable" }
    }
    if (res.status === 404 && pages === 0) return { kind: "not_found" }
    if (res.status !== 200) return { kind: "unavailable" }
    const parsed = parseArenaRecords(res.body)
    if (!parsed) return { kind: "unavailable" }
    for (const row of parsed.rows) {
      if (seen.has(row.tokenId)) return { kind: "unavailable" }
      seen.add(row.tokenId)
      all.push(row)
    }
    hasMore = parsed.hasMore
  }
  return { kind: "ok", rows: all, complete: !hasMore, pages }
}

/** Agents only, most rounds played first, then by Normie number. The order below the minimum is not a rank. */
export function arenaAgents(rows: readonly ArenaRecordRow[]): ArenaRecordRow[] {
  return rows.filter((r) => r.agentId !== null).sort((a, b) => b.roundsPlayed - a.roundsPlayed || a.tokenId - b.tokenId)
}

/** A Normie's first-round date. "unknown" = not read yet (over the cap) or couldn't be read. */
export type FirstRound = { kind: "known"; date: string } | { kind: "unknown" }

export type ArenaRankStatus = "not_enough_rounds" | "first_round_unchecked" | "not_enough_days" | "gate_unchecked" | "gate_not_passed" | "ranked"

export const ARENA_RANK_STATUS_TEXT: Record<ArenaRankStatus, string> = {
  not_enough_rounds: "Not enough rounds yet",
  first_round_unchecked: "Enough rounds; first-round date not checked yet",
  not_enough_days: "Enough rounds; not enough days since its first round yet",
  gate_unchecked: "Meets the minimum; trust gate not confirmed yet",
  gate_not_passed: "Meets the minimum; not past the trust gate",
  ranked: "Ranked",
}

const DAY_MS = 86_400_000

/** Whole days between an ISO time and now. Null when the time can't be read or is in the future. */
export function daysSince(iso: string, now: Date): number | null {
  const t = Date.parse(iso)
  if (!Number.isFinite(t) || t > now.getTime()) return null
  return Math.floor((now.getTime() - t) / DAY_MS)
}

/** Where a Normie stands. "ranked" needs the minimum (rounds and days) AND a gate result that is fresh, readable and passed. */
export function arenaRankStatus(row: ArenaRecordRow, first: FirstRound, now: Date, gate: GateView = { status: "not_checked", text: "", checked_at: null }): ArenaRankStatus {
  if (row.roundsPlayed < ARENA_RANK_MINIMUM.rounds) return "not_enough_rounds"
  if (first.kind === "unknown") return "first_round_unchecked"
  const days = daysSince(first.date, now)
  if (days === null) return "first_round_unchecked"
  if (days < ARENA_RANK_MINIMUM.days) return "not_enough_days"
  if (gate.status === "passed") return "ranked"
  return gate.status === "not_passed" ? "gate_not_passed" : "gate_unchecked"
}

export type ArenaRankRow = {
  token_id: number
  agent_id: number
  rounds_played: number
  wins: number
  status: ArenaRankStatus
  status_text: string
  /** 1 = best win rate among ranked agents. Null for everyone who isn't ranked. */
  rank: number | null
  /** The start of its first Arena round, when the gate table has it. */
  first_round_date: string | null
  /** The trust gate, from the table: status, plain words and when it was checked. */
  gate: GateView
  record_path: string
}

export type ArenaRankResult =
  | { kind: "unavailable" }
  | { kind: "not_found"; as_of: string }
  | { kind: "empty"; as_of: string }
  | {
      kind: "ok"
      as_of: string
      /** Ranked agents first (best win rate first), then the rest by rounds played and Normie number. */
      normies: ArenaRankRow[]
      counts: { listed: number } & Record<ArenaRankStatus, number>
      /** False when the gate table couldn't be read: nobody is ranked from it, and the answer isn't cached. */
      gate_read: boolean
      /**
       * How much of the official list was read. `complete` false = the official list has more rows. `rounds_differ`
       * false = every row read has the same rounds played, so their order says nothing.
       */
      coverage: { pages_read: number; rows_read: number; agents_listed: number; complete: boolean; rounds_differ: boolean }
    }

/** Win rate order: wins ÷ rounds, then more rounds played, then Normie number. Compared without rounding. */
export function byWinRate(a: { wins: number; rounds_played: number; token_id: number }, b: { wins: number; rounds_played: number; token_id: number }): number {
  return b.wins * a.rounds_played - a.wins * b.rounds_played || b.rounds_played - a.rounds_played || a.token_id - b.token_id
}

/**
 * The rank page's answer. `gates` is the gate table for these agents, or null when it couldn't be read (then nobody is
 * ranked). First-round dates come from the same rows.
 */
export function buildArenaRank(read: ArenaRecordsRead, gates: ReadonlyMap<number, GateRow> | null, now: Date): ArenaRankResult {
  if (read.kind === "unavailable") return { kind: "unavailable" }
  const asOf = now.toISOString()
  if (read.kind === "not_found") return { kind: "not_found", as_of: asOf }
  const agents = arenaAgents(read.rows)
  if (agents.length === 0) return { kind: "empty", as_of: asOf }
  const counts = { listed: agents.length, ranked: 0, not_enough_rounds: 0, first_round_unchecked: 0, not_enough_days: 0, gate_unchecked: 0, gate_not_passed: 0 }
  const rows = agents.map((row): ArenaRankRow => {
    const stored = gates?.get(row.tokenId)
    const gate = gates ? gateView(stored, now) : GATE_TABLE_UNREADABLE
    const first: FirstRound = stored?.first_round_at ? { kind: "known", date: stored.first_round_at } : { kind: "unknown" }
    const status = arenaRankStatus(row, first, now, gate)
    counts[status] += 1
    return {
      token_id: row.tokenId,
      agent_id: row.agentId as number,
      rounds_played: row.roundsPlayed,
      wins: row.wins,
      status,
      status_text: ARENA_RANK_STATUS_TEXT[status],
      rank: null,
      first_round_date: first.kind === "known" ? first.date : null,
      gate,
      record_path: `/record/${row.tokenId}`,
    }
  })
  const ranked = rows.filter((r) => r.status === "ranked").sort(byWinRate)
  // Equal win rate and equal rounds share a rank; the next rank skips, so the numbers always match the raw counts.
  ranked.forEach((r, i) => {
    const prev = ranked[i - 1]
    r.rank = prev && prev.wins * r.rounds_played === r.wins * prev.rounds_played && prev.rounds_played === r.rounds_played ? prev.rank : i + 1
  })
  const normies = [...ranked, ...rows.filter((r) => r.status !== "ranked")]
  return {
    kind: "ok",
    as_of: asOf,
    normies,
    counts,
    gate_read: gates !== null,
    coverage: { pages_read: read.pages, rows_read: read.rows.length, agents_listed: agents.length, complete: read.complete, rounds_differ: new Set(read.rows.map((r) => r.roundsPlayed)).size > 1 },
  }
}

export const ARENA_RANK_MINIMUM_TEXT = `Minimum before any rank: ${ARENA_RANK_MINIMUM.rounds} rounds played and ${ARENA_RANK_MINIMUM.days} days since the Normie's first round, plus the trust gate (ERC-8004 registered, and clean ownership and delegation)`

export function arenaRankText(result: ArenaRankResult): string {
  switch (result.kind) {
    case "unavailable":
      return "Couldn't read the Arena right now. Try again in a minute"
    case "not_found":
      return "The official Arena data has no records list right now"
    case "empty":
      return "No Arena agents in the official records yet"
    case "ok": {
      const n = result.normies.length
      const ranked = result.counts.ranked
      if (ranked > 0) return `${ranked} of ${n} listed ${ranked === 1 ? "agent is" : "agents are"} ranked`
      const below = result.counts.not_enough_rounds
      return below === n ? `No agent is ranked yet: all ${n} listed have not enough rounds yet` : `No agent is ranked yet: ${below} of ${n} listed have not enough rounds yet`
    }
  }
}

/** What the list covers, in plain words. */
export function arenaRankCoverageText(c: { rows_read: number; complete: boolean; rounds_differ: boolean }): string {
  const covers = c.complete ? `Covers all ${c.rows_read} Normies in the official records list` : `Covers ${c.rows_read} of the official list`
  // "Top N by rounds played" is only true when the rows read actually differ in rounds played.
  if (!c.rounds_differ) return `${covers}. Every Normie here has played the same number of rounds, so this order means nothing yet`
  return c.complete ? covers : `Covers the top ${c.rows_read} by rounds played; the official list has more`
}

export function arenaRankCacheControl(result: ArenaRankResult): string {
  // Couldn't read the Arena, or couldn't read the gate table: never cached.
  return result.kind === "unavailable" || (result.kind === "ok" && !result.gate_read) ? "no-store" : `public, s-maxage=${ARENA_RANK_CACHE_SECONDS}, stale-while-revalidate=${ARENA_RANK_CACHE_SECONDS * 2}`
}

/** The API answer, built field by field so nothing from the upstream response (amounts, wallets, error text) passes through. */
export function arenaRankResponse(result: ArenaRankResult): { status: number; body: Record<string, unknown>; cacheControl: string } {
  const cacheControl = arenaRankCacheControl(result)
  const base = { result: result.kind, text: arenaRankText(result), label: ARENA_RANK_LABEL }
  if (result.kind === "unavailable") return { status: 503, body: base, cacheControl }
  const rest = {
    minimum: { rounds: ARENA_RANK_MINIMUM.rounds, days_since_first_round: ARENA_RANK_MINIMUM.days, text: ARENA_RANK_MINIMUM_TEXT },
    rank_order: ARENA_RANK_ORDER_TEXT,
    source: { kind: "official_api", label: ARENA_RANK_SOURCE_LABEL, ref: ARENA_RANK_REF },
    as_of: result.as_of,
  }
  if (result.kind !== "ok") return { status: result.kind === "not_found" ? 404 : 200, body: { ...base, ranked: [], normies: [], ...rest }, cacheControl }
  return {
    status: 200,
    body: {
      ...base,
      ranked: result.normies.filter((n) => n.rank !== null),
      normies: result.normies,
      counts: result.counts,
      gate: { read: result.gate_read, source: "NCH trust gate: the two Pulse checks, stored by a scheduled job", max_age_days: ARENA_GATE_MAX_AGE_DAYS },
      coverage: { ...result.coverage, text: arenaRankCoverageText(result.coverage) },
      ...rest,
    },
    cacheControl,
  }
}
