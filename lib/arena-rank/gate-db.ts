// Arena rank step 2: reads and writes of `arena_rank_gate` (Claude, 2026-12-13). Server-only: the service-role client.
// A failed read is null ("couldn't read"), never an empty table.

import { getPrivateDb } from "@/lib/db/supabase"

import { ARENA_GATE_TABLE, parseGateRow, type GateRow } from "./gate"

const COLUMNS = "token_id,agent_id,registered,clean_ownership,readable,first_round_at,checked_at"

/** The stored rows for these Normies, by number. Null when the table couldn't be read. */
export async function readGateRows(tokenIds: readonly number[]): Promise<Map<number, GateRow> | null> {
  const out = new Map<number, GateRow>()
  if (tokenIds.length === 0) return out
  const db = getPrivateDb()
  if (!db) return null
  try {
    const { data, error } = await db.from(ARENA_GATE_TABLE).select(COLUMNS).in("token_id", [...new Set(tokenIds)])
    if (error || !Array.isArray(data)) return null
    for (const raw of data) {
      const row = parseGateRow(raw)
      if (row) out.set(row.token_id, row)
    }
    return out
  } catch {
    return null
  }
}

/** Store checked rows. False when the write failed. */
export async function writeGateRows(rows: readonly GateRow[]): Promise<boolean> {
  if (rows.length === 0) return true
  const db = getPrivateDb()
  if (!db) return false
  try {
    const { error } = await db.from(ARENA_GATE_TABLE).upsert([...rows], { onConflict: "token_id" })
    return !error
  } catch {
    return false
  }
}
