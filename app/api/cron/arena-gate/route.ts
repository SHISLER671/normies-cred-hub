// GET /api/cron/arena-gate: fills the Arena rank's trust-gate table a small batch at a time (lib/arena-rank/gate-cron.ts).
// Cron-only: the bearer CRON_SECRET is required (isAuthorizedCron). No other caller can trigger it, and the
// x-vercel-cron header is not proof. Read-only on chain; it writes only to NCH's own `arena_rank_gate` table.

import { type NextRequest, NextResponse } from "next/server"

import { runArenaGateCron } from "@/lib/arena-rank/gate-cron"
import { ARENA_GATE_CRON_DEPS } from "@/lib/arena-rank/gate-check"

export const dynamic = "force-dynamic"
export const maxDuration = 300

export async function GET(req: NextRequest) {
  const r = await runArenaGateCron(req.headers.get("authorization"), process.env.CRON_SECRET, ARENA_GATE_CRON_DEPS)
  return NextResponse.json(r.body, { status: r.status, headers: { "Cache-Control": "no-store" } })
}
