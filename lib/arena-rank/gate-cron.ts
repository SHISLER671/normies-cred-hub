// Arena rank step 2: the job that fills `arena_rank_gate` (Claude, 2026-12-13). Kept apart from the route so it can be
// tested without Next, Supabase or the network.
//
// One run: read the same list the rank page shows, pick up to ARENA_GATE_BATCH agents (never checked first, then the
// oldest), and check them one after another: one Pulse check and one round-list read each. Never in a burst, and it
// stops early when its time is nearly up. Only the bearer CRON_SECRET may start it (isAuthorizedCron).

import { isAuthorizedCron } from "@/lib/security/cron-auth"

import { arenaAgents, type ArenaRecordsRead } from "./core"
import { ARENA_GATE_BATCH, gateRowFor, planGateBatch, type GateCheck, type GateRow } from "./gate"

/** The job stops starting new checks after this long, and writes what it has. */
export const ARENA_GATE_TIME_BUDGET_MS = 200_000

export type GateCronDeps = {
  readRecords: () => Promise<ArenaRecordsRead>
  readRows: (tokenIds: readonly number[]) => Promise<Map<number, GateRow> | null>
  checkAgent: (tokenId: number) => Promise<GateCheck>
  writeRows: (rows: readonly GateRow[]) => Promise<boolean>
  now?: () => Date
  batch?: number
  budgetMs?: number
}

export type GateCronResult = {
  status: 200 | 401 | 503
  body: { ok: boolean; error?: string; listed?: number; checked?: number; readable?: number; unreadable?: number; kept?: number; written?: number }
}

export async function runArenaGateCron(authorization: string | null, cronSecret: string | undefined, deps: GateCronDeps): Promise<GateCronResult> {
  if (!isAuthorizedCron(authorization, cronSecret)) return { status: 401, body: { ok: false, error: "Unauthorized" } }
  const now = deps.now ?? (() => new Date())
  const started = now().getTime()
  try {
    const records = await deps.readRecords()
    if (records.kind !== "ok") return { status: 503, body: { ok: false, error: "Couldn't read the Arena records" } }
    const agents = arenaAgents(records.rows)
    const ids = agents.map((a) => a.tokenId)
    const rows = await deps.readRows(ids)
    if (!rows) return { status: 503, body: { ok: false, error: "Couldn't read the gate table" } }

    const agentIdOf = new Map(agents.map((a) => [a.tokenId, a.agentId]))
    const out: GateRow[] = []
    let checked = 0
    let readable = 0
    let unreadable = 0
    let kept = 0
    for (const tokenId of planGateBatch(ids, rows, deps.batch ?? ARENA_GATE_BATCH)) {
      if (now().getTime() - started > (deps.budgetMs ?? ARENA_GATE_TIME_BUDGET_MS)) break
      const check = await deps.checkAgent(tokenId).catch((): GateCheck => ({ gate: null, first_round_at: null }))
      checked += 1
      if (check.gate) readable += 1
      else unreadable += 1
      const row = gateRowFor(tokenId, agentIdOf.get(tokenId) ?? null, check, rows.get(tokenId), now())
      if (row) out.push(row)
      else kept += 1
    }
    const written = await deps.writeRows(out)
    if (!written) return { status: 503, body: { ok: false, error: "Couldn't write the gate table", listed: ids.length, checked, readable, unreadable, kept } }
    return { status: 200, body: { ok: true, listed: ids.length, checked, readable, unreadable, kept, written: out.length } }
  } catch {
    return { status: 503, body: { ok: false, error: "The gate job did not complete" } }
  }
}
