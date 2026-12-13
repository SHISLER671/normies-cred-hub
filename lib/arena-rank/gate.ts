// Arena rank step 2: the trust gate (Claude, 2026-12-13). Pure functions; the database and the job are in gate-db.ts and
// gate-cron.ts.
//
// An agent may be ranked only if it clears the Pulse gate: BOTH "ERC-8004 registered" and "Clean ownership & delegation"
// in its Pulse breakdown. Never a Pulse level, and never popularity. One Pulse check costs about 12 outside reads, so the
// rank page never makes one: a cron job stores each agent's two checks in `arena_rank_gate`
// (supabase/sql/2026-12-13-arena-rank-gate.sql) and the page reads the table.
//   - "Couldn't read" is its own state. It is never stored or shown as a pass or a fail, and it never ranks anyone.
//   - A result older than ARENA_GATE_MAX_AGE_DAYS no longer counts: ownership can change, so a stale pass ranks nobody.
//   - Every result carries when it was checked.

import { GATE_CLEAN_OWNERSHIP, GATE_REGISTERED } from "@/lib/record-card/build"

/** Agents checked per cron run. */
export const ARENA_GATE_BATCH = 20
/** A gate result older than this no longer ranks an agent. */
export const ARENA_GATE_MAX_AGE_DAYS = 7
export const ARENA_GATE_TABLE = "arena_rank_gate"

export type GateRow = {
  token_id: number
  agent_id: number | null
  registered: boolean | null
  clean_ownership: boolean | null
  readable: boolean
  /** ISO-8601 UTC, or null when not known. */
  first_round_at: string | null
  /** ISO-8601 UTC. */
  checked_at: string
}

const iso = (v: unknown): string | null => {
  if (typeof v !== "string") return null
  const t = Date.parse(v)
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

/** A row as read from the table. Strict: anything that isn't the stored shape is dropped (null), never guessed. */
export function parseGateRow(raw: unknown): GateRow | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (typeof r.token_id !== "number" || !Number.isInteger(r.token_id) || r.token_id < 0 || r.token_id > 9999) return null
  if (typeof r.readable !== "boolean") return null
  const checked = iso(r.checked_at)
  if (checked === null) return null
  const bool = (v: unknown) => (typeof v === "boolean" ? v : null)
  const registered = bool(r.registered)
  const clean = bool(r.clean_ownership)
  if (r.readable ? registered === null || clean === null : registered !== null || clean !== null) return null
  const agent = typeof r.agent_id === "number" && Number.isInteger(r.agent_id) && r.agent_id > 0 ? r.agent_id : null
  return { token_id: r.token_id, agent_id: agent, registered, clean_ownership: clean, readable: r.readable, first_round_at: r.first_round_at == null ? null : iso(r.first_round_at), checked_at: checked }
}

/** The two gate checks from a Pulse breakdown. The strings are the ones lib/api/agent-pulse.ts writes. */
export function gateChecks(breakdown: readonly string[]): { registered: boolean; clean_ownership: boolean } {
  return { registered: breakdown.includes(GATE_REGISTERED), clean_ownership: breakdown.includes(GATE_CLEAN_OWNERSHIP) }
}

export type GateStatus = "passed" | "not_passed" | "unreadable" | "stale" | "not_checked"
export type GateView = { status: GateStatus; text: string; checked_at: string | null }

const DAY_MS = 86_400_000

/** What the page says about one agent's gate. Only "passed" lets an agent be ranked. */
export function gateView(row: GateRow | undefined, now: Date): GateView {
  if (!row) return { status: "not_checked", text: "Not checked yet", checked_at: null }
  const age = now.getTime() - Date.parse(row.checked_at)
  if (!Number.isFinite(age) || age < -DAY_MS || age > ARENA_GATE_MAX_AGE_DAYS * DAY_MS) {
    return { status: "stale", text: `Checked more than ${ARENA_GATE_MAX_AGE_DAYS} days ago; waiting for a fresh check`, checked_at: row.checked_at }
  }
  if (!row.readable) return { status: "unreadable", text: "Couldn't check", checked_at: row.checked_at }
  if (row.registered && row.clean_ownership) return { status: "passed", text: "Passed", checked_at: row.checked_at }
  const missing = [!row.registered && "ERC-8004 registered", !row.clean_ownership && "clean ownership and delegation"].filter(Boolean)
  return { status: "not_passed", text: `Not passed: needs ${missing.join(" and ")}`, checked_at: row.checked_at }
}

/** Shown for every agent when the table itself couldn't be read. Nobody is ranked from it. */
export const GATE_TABLE_UNREADABLE: GateView = { status: "unreadable", text: "Couldn't read the trust-gate results right now", checked_at: null }

/**
 * Which agents the job checks this run: those with no row first (in list order), then the ones checked longest ago,
 * up to `batch`. Agents that aren't on the list are never checked.
 */
export function planGateBatch(listed: readonly number[], rows: ReadonlyMap<number, GateRow>, batch = ARENA_GATE_BATCH): number[] {
  const unique = [...new Set(listed)]
  const missing = unique.filter((id) => !rows.has(id))
  const oldest = unique
    .filter((id) => rows.has(id))
    .sort((a, b) => Date.parse((rows.get(a) as GateRow).checked_at) - Date.parse((rows.get(b) as GateRow).checked_at) || a - b)
  return [...missing, ...oldest].slice(0, Math.max(0, batch))
}

/** The outcome of checking one agent. `gate: null` = the Pulse check couldn't be read. */
export type GateCheck = { gate: { registered: boolean; clean_ownership: boolean } | null; first_round_at: string | null }

/**
 * The row to store for one check, or null to leave the stored row as it is. A check that couldn't be read never replaces
 * a readable row (that row simply ages out); with no readable row it is stored as "couldn't read". The first-round date
 * never moves later and is kept when a later read doesn't give one.
 */
export function gateRowFor(tokenId: number, agentId: number | null, check: GateCheck, existing: GateRow | undefined, now: Date): GateRow | null {
  const first = [existing?.first_round_at ?? null, check.first_round_at].filter((v): v is string => v !== null).sort()[0] ?? null
  if (!check.gate) {
    if (existing?.readable) return null
    return { token_id: tokenId, agent_id: agentId, registered: null, clean_ownership: null, readable: false, first_round_at: first, checked_at: now.toISOString() }
  }
  return { token_id: tokenId, agent_id: agentId, registered: check.gate.registered, clean_ownership: check.gate.clean_ownership, readable: true, first_round_at: first, checked_at: now.toISOString() }
}
