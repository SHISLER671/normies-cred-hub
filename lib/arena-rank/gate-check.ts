// Arena rank step 2: what the cron job really reads and writes (Claude, 2026-12-13). Only the cron route imports this
// file, so the rank page and its API can't reach a Pulse check or a chain read.

import { getAgentPulse } from "@/lib/api/agent-pulse"
import { readArenaRounds, type ArenaRoundsRead } from "@/lib/record-card/arena-rounds"

import { readArenaRecords } from "./core"
import { gateChecks, type GateCheck } from "./gate"
import type { GateCronDeps } from "./gate-cron"
import { readGateRows, writeGateRows } from "./gate-db"
import { firstRoundFrom, getArena } from "./load"

type Get = (path: string) => Promise<{ status: number; body: unknown }>
type Pulse = (tokenId: number) => Promise<{ ok: true; data: { breakdown: readonly string[] } } | { ok: false }>

/**
 * One agent's check: a Pulse check (the two gate checks come from its breakdown, never its level) and its round list
 * (for the first-round date). A Pulse check that couldn't be read is `gate: null`, never a fail.
 */
export async function checkAgentGate(tokenId: number, get: Get = getArena, pulse: Pulse = getAgentPulse): Promise<GateCheck> {
  const p = await pulse(tokenId).catch(() => null)
  const first = firstRoundFrom(await readArenaRounds(tokenId, get).catch((): ArenaRoundsRead => ({ kind: "unavailable" })))
  return { gate: p && p.ok ? gateChecks(p.data.breakdown) : null, first_round_at: first.kind === "known" ? first.date : null }
}

export const ARENA_GATE_CRON_DEPS: GateCronDeps = {
  readRecords: () => readArenaRecords(getArena),
  readRows: readGateRows,
  checkAgent: (tokenId) => checkAgentGate(tokenId),
  writeRows: writeGateRows,
}
