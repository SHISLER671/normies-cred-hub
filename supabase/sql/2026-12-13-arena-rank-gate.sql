-- APPLIED 2026-12-13 (12:55 UTC) by Claude via the Supabase connector, at Ryan's request ("do the sql"). Do not re-run.
-- Arena rank step 2: trust-gate results per Arena agent. Applied to the NCH Supabase project (rvbbpuulwsatykcredbh) as migration arena_rank_gate.
-- Verified after apply: 7 columns as below, RLS on and forced, 0 policies, no grants to anon or authenticated, 0 rows.
-- Contract: .claude/contracts/arena-gate.txt (#252). Code: lib/arena-rank/, app/api/cron/arena-gate/route.ts.
--
-- Purpose: the Arena rank page (/arena/rank) may rank an agent only if it clears the Pulse gate: both "ERC-8004 registered"
-- and "Clean ownership & delegation" in its Pulse breakdown (never a Pulse level). One Pulse check costs about 12 outside
-- reads, so the page never checks on a view. A cron job fills this table a small batch at a time, and the page reads it.
--
-- What a row holds: public data only. A Normie number, its ERC-8004 agent id, two true/false checks, the date of its first
-- Arena round (from the official round list) and when the row was checked. No wallet, no owner, no amounts.
-- "Couldn't read" is its own state: readable = false with both checks null. It is never stored as a pass or a fail.
--
-- Server-only: RLS on and forced, no policies, no grants to anon or authenticated. The site reads and writes it with the
-- service role (lib/db/supabase.ts getPrivateDb). No function is created, so there is no SECURITY DEFINER to revoke.

begin;

create table if not exists public.arena_rank_gate (
  token_id integer primary key check (token_id between 0 and 9999),
  agent_id integer check (agent_id is null or agent_id > 0),

  -- The two Pulse gate checks. Null only when the check couldn't be read.
  registered boolean,
  clean_ownership boolean,
  readable boolean not null,

  -- Start of the first Arena round this Normie played, from GET /arena/normie/{id}/rounds. Null = not known.
  first_round_at timestamptz,

  -- When this row was last checked. Every row has one.
  checked_at timestamptz not null default now(),

  constraint arena_rank_gate_readable_chk check (
    (readable and registered is not null and clean_ownership is not null)
    or (not readable and registered is null and clean_ownership is null)
  )
);

create index if not exists arena_rank_gate_checked_at_idx on public.arena_rank_gate (checked_at);

comment on table public.arena_rank_gate is
  'Arena rank trust gate per Normie agent: the two Pulse gate checks, first Arena round date and when checked. Public data only. Server-only (service role); filled by the arena-gate cron.';

alter table public.arena_rank_gate enable row level security;
alter table public.arena_rank_gate force row level security;
revoke all on table public.arena_rank_gate from anon, authenticated;

commit;
