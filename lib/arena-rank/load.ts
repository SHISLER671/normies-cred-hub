// Arena skill rank: the reads (Claude, 2026-11-17; gate table 2026-12-13). Read-only.
//
// One page view reads at most ARENA_RANK_MAX_PAGES pages of `/arena/records?sort=rounds` through the polite Arena
// reader (shared 60 s cache, backoff) and the stored gate rows for the listed agents (one database read). It makes no
// Pulse check, no chain read and no per-Normie Arena read: those are the cron job's (./gate-check.ts, ./gate-cron.ts).

import { arenaGet } from "@/lib/arena-api"
import type { ArenaRoundsRead } from "@/lib/record-card/arena-rounds"

import { arenaAgents, buildArenaRank, readArenaRecords, type ArenaRankResult, type ArenaRecordsRead, type FirstRound } from "./core"
import type { GateRow } from "./gate"
import { readGateRows } from "./gate-db"

type Get = (path: string) => Promise<{ status: number; body: unknown }>

export async function getArena(path: string): Promise<{ status: number; body: unknown }> {
  const r = await arenaGet(path)
  if (r.ok) return { status: r.status, body: r.data }
  if (r.reason === "http") return { status: r.status, body: null }
  throw new Error("arena read failed")
}

/**
 * The date of the first round a Normie played, from its round history. Unknown when the history couldn't be read, has
 * no dated round it played, or is longer than the pages read and so may be missing its earliest rounds.
 */
export function firstRoundFrom(read: ArenaRoundsRead): FirstRound {
  if (read.kind !== "ok" || !read.complete) return { kind: "unknown" }
  const dates = read.rounds.filter((r) => r.played === true && r.date !== null).map((r) => r.date as string)
  if (dates.length === 0) return { kind: "unknown" }
  return { kind: "known", date: dates.reduce((a, b) => (a < b ? a : b)) }
}

export type ArenaRankDeps = { get: Get; readGates: (tokenIds: readonly number[]) => Promise<Map<number, GateRow> | null>; now?: () => Date }

/** The rank page's answer. Never throws. */
export async function loadArenaRank(deps: ArenaRankDeps = { get: getArena, readGates: readGateRows }): Promise<ArenaRankResult> {
  const now = (deps.now ?? (() => new Date()))()
  const records: ArenaRecordsRead = await readArenaRecords(deps.get)
  const gates = records.kind === "ok" ? await deps.readGates(arenaAgents(records.rows).map((r) => r.tokenId)).catch(() => null) : null
  return buildArenaRank(records, gates, now)
}
