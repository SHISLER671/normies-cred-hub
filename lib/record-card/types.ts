// Normie record card — shared types. Shape follows docs/zulo/record-card-spec.md (spec v0.1).
// Every value is wrapped in a Field so a reader always sees where it came from, how it is labelled, and when it was read.

import type { AgentCardCheck } from "@/lib/agent-card"
import type { OwnershipCheck } from "@/lib/ownership-check"

export type SourceKind = "onchain" | "official_api" | "nch_computed" | "self_reported" | "chat_rating"

/**
 * Plain-word field labels. Only `verified` fields may ever count toward a rank. "round in progress": an official count
 * from a round that hasn't ended, so it can still change.
 */
export type FieldLabel = "verified" | "self-reported" | "chat-rating" | "pending" | "unavailable" | "round in progress"

export type Field<T> = {
  value: T | null
  label: FieldLabel
  source: { kind: SourceKind; ref: string }
  /** ISO-8601 UTC, when NCH read it. */
  as_of: string
  source_block?: number
  pending_reason?: string
}

export type CardStatus = "not_awakened" | "arena_not_live" | "arena_source_pending" | "unranked" | "ranked"

export type RecordCard = {
  spec_version: "0.1"
  token_id: number
  card_status: CardStatus
  /** Plain-word line for the UI. */
  card_status_text: string
  generated_at: string
  identity: {
    agent_id: Field<number>
    awakened_at: Field<string>
    agent_name: Field<string>
    /** What it was minted as: Human, Cat, Alien or Agent (/agents/identity, or /traits). A Zombie keeps its mint type here. */
    mint_type: Field<string>
    /** What it is now, from the official /metadata (e.g. "Zombie" for #2, minted Human). Optional so older cached cards type-check. */
    type?: Field<string>
    is_zombie: Field<boolean>
    level: Field<number>
    pixels_attached: Field<number>
    pixels_locked: Field<number>
    pixels_free: Field<number>
    /**
     * Arena Canvas rank: a name for the Level band, per the official Arena entry page (lib/normies-canon.ts). A label, never a
     * score: `counts_toward_rank` is always false. Optional so older cached cards type-check.
     */
    arena_canvas_rank?: ArenaCanvasRankField
    image_url: string
  }
  context: {
    owner: Field<string>
    canvas_delegate: Field<string>
    grid_size: Field<number>
    customized: Field<boolean>
    base_cleared: Field<boolean>
  }
  /** Pulse = trust. The gate for any sector rank is two trust checks, never a level threshold. */
  pulse: {
    level: number | null
    max_level: number
    status: string | null
    breakdown: string[]
    /** The trust checks still missing, in plain words. Null when all four pass or when Pulse is unavailable. */
    next_signal: string | null
    /**
     * Raw usage behind the "Trending on NCH" badge: distinct callers in the window, shown so a botted spike is visible.
     * Popularity is separate from trust and never changes the level. Null when the counters couldn't be read.
     * Optional so older cached cards still type-check.
     */
    popularity?: {
      label: "Popularity"
      pulse_checkers: number
      paths_users: number
      lookback_days: number
      popular: boolean
    } | null
    /** "Trending on NCH": the popularity threshold is met. False when the counters couldn't be read. Never changes `level`. Optional so older cached cards still type-check. */
    trending?: boolean
    /**
     * Why "Has active agent card" passed or didn't (lib/agent-card.ts): the card was read, with its sha256. It means the card
     * is published and names this agent, not that the agent is online. Null when the Pulse is unavailable. Optional so
     * older cached cards still type-check.
     */
    agent_card?: AgentCardCheck | null
    gate: {
      passed: boolean
      registered: boolean
      clean_ownership: boolean
      text: string
    }
    /**
     * Why "Clean ownership & delegation" passed or didn't (lib/ownership-check.ts), with the same check in plain words.
     * A leftover delegate from a previous owner is listed but doesn't fail the check on its own. Null when the Pulse is
     * unavailable. Optional so older cached cards still type-check.
     */
    ownership_check?: (OwnershipCheck & { lines: string[] }) | null
    available: boolean
  }
  /** Sector ranks (skill). Arena is the first sector; Trading and Tools/utility arrive with their own specs. */
  sectors: {
    arena: ArenaSector
    /** Announced by @serc1n (2026-10-19), pending until it launches with official data. */
    canvas: CanvasSector
  }
  /** Zero weight: shown beside the record, never counted toward rank or Pulse. */
  chat_rating: {
    label: "Chat rating"
    counts_toward_rank: false
    counts_toward_pulse: false
    available: boolean
    ranked: boolean
    score: number | null
    stars: number | null
    raw: { ratings: number; unique_raters: number; average: number | null }
    min_unique_raters: number
  } | null
  self_reported: Array<{ claim: string; url: string | null; reported_at: string; by: "owner" | "agent" | "third_party" }>
  disclaimer: string
}

export type ArenaCanvasRankField = Field<string> & {
  counts_toward_rank: false
  /** The Normie's Level the rank was read from (official API), or null when Level is unavailable. */
  from_level: number | null
  source_url: string
  source_published: string
  note: string | null
}

export type ArenaRecord = {
  /** Arena rounds played (the official API's `roundsPlayed`). */
  matches: Field<number>
  wins: Field<number>
  losses: Field<number>
  /** Retired: always null ("Replaced by prize_won. NCH does not show net figures."). Kept because the API is additive only. */
  pixels_net: Field<number>
  /**
   * Prizes this Normie actually won in ended rounds, summed (#PIXEL). Pending until settled prizes are built. Fees are
   * never subtracted from it or shown beside it. Optional so older cached cards still type-check.
   */
  prize_won?: Field<number> & { unit?: "#PIXEL"; source_url?: string }
  last_match_at: Field<string>
}

/** Whether the Normie is registered or entered in Arena. Being registered is not a record. The official data no longer gives a line or position. */
export type ArenaEntry = {
  entered: Field<boolean>
  in_line: Field<boolean>
  /** Place in the line. Pending when not in line or when the official data gives none. */
  line_position: Field<number>
  /** Official Arena state in plain words (active, short, cleared, not registered). */
  state?: Field<string>
  /** ERC-8004 agent this Normie is linked to in the Arena (official `agentId`). */
  agent_id?: Field<number>
  /** Skins bought for this Normie: a count, never an amount. */
  skins?: Field<number>
}

export type ArenaSector = {
  /**
   * not_live: Arena's official status isn't LIVE. source_pending: the official data couldn't be read. not_entered: never
   * opted in. entered: registered or in the current round, no round played yet (no record). unranked: has played,
   * below the ranking minimum.
   */
  status: "not_live" | "source_pending" | "not_entered" | "entered" | "unranked" | "ranked"
  status_text: string
  /** Optional so older cached cards still type-check. */
  entry?: ArenaEntry
  record: ArenaRecord
  rank: { ranked: false; score: null; reason: string } | { ranked: true; score: number; reason: null }
  /** Official watch link (arena.normies.art/world/pixel?follow=<id>, per the official Arena guide), once a Normie is entered. */
  watch_url?: string
  /** The Normie's life page on the official Arena site (arena.normies.art/world/normie/<id>), once it is entered. */
  profile_url?: string
  /** Its Arena skin image (arena.normies.art), only when the official API counts at least one skin. */
  skin_image_url?: string
  /**
   * Its rounds, newest first, from `GET /arena/normie/{id}/rounds`. Set only for an entered Normie whose Arena state was
   * read. Optional so older cached cards still type-check.
   */
  round_history?: ArenaRoundHistory
  /**
   * What the Arena site itself reports for this Normie right now (lib/arena-live/). The Arena's own live standing, as
   * reported: not an NCH rank, never counted toward a sector rank or Pulse. Set only for an entered Normie. Optional so
   * older cached cards still type-check.
   */
  live?: ArenaLive
  /**
   * The current open round's pool total, as the official API reports it (`GET /arena/status` → `round.pool`). The whole
   * round's pool, not this Normie's: never a prize, a share or a projection. Set only for an entered Normie while a
   * round is open. Optional so older cached cards still type-check.
   */
  round_pool?: ArenaRoundPool
}

export type ArenaRoundPool = {
  round: number
  /** Whole #PIXEL. */
  amount: number
  unit: "#PIXEL"
  /** "Current round pool: N #PIXEL (sponsorship plus entry fees, as reported by api.normies.art, as of <time>; can change until the round ends)". */
  text: string
  note: string
  source: { kind: "official_api"; ref: string; label: string; url: string }
  /** ISO-8601 UTC, when NCH read it. */
  as_of: string
}

/**
 * The live Arena feed for one Normie, from the Arena site's public GET routes (arena.normies.art). No amounts.
 * "unavailable" = any of the reads failed or came back in a shape NCH doesn't know: nothing is shown, never zeros.
 */
export type ArenaLive =
  | { status: "unavailable"; status_text: string; source: { label: string; refs: string[] }; as_of: string }
  /** No game is running: the Arena site reports the break between games. `starts_at` is ISO-8601 UTC. */
  | { status: "between_games"; status_text: string; next_game: { game: number; starts_at: string }; source: { label: string; refs: string[] }; as_of: string }
  | {
      status: "ok"
      /** "The Arena currently reports #N of M". */
      status_text: string
      /** The Arena's own rank in the current game. Not an NCH rank. */
      live_rank: { rank: number; of: number; text: string }
      /** Arena PX: the game's own score and currency. Not #PIXEL; never converted. */
      live_score_px: number
      where: "playing" | "resting" | "waiting"
      where_text: string
      /** When a resting Normie is due back (ISO-8601 UTC), when the Arena gives it. */
      back_at: string | null
      kills: number
      deaths: number
      /** The Arena's `agentKills`. */
      duels_won: number
      /** `phase` is one word as the Arena reports it. `ends_at` is ISO-8601 UTC; the page shows it in the viewer's local time. */
      round: { game: number; phase: string; ends_at: string; players: number }
      note: string
      source: { label: string; refs: string[] }
      /** ISO-8601 UTC, when NCH read it. */
      as_of: string
    }

/**
 * One Arena round for one Normie, as the official data states it. No per-round win and no #PIXEL amounts.
 * in_progress: the round is open, so nothing about it is final. ended: it finished; `played` says whether this Normie
 * played. cancelled / not_started: the round's official status. unreadable: the status or `played` couldn't be read.
 */
export type ArenaRoundEntry = {
  round: number
  state: "in_progress" | "ended" | "cancelled" | "not_started" | "unreadable"
  /** Official `played`. Null when the round couldn't be read. */
  played: boolean | null
  /** Plain words for the UI: "Round in progress", "Won N #PIXEL", "Played", "Did not play", "Round cancelled", "Not started yet", "Couldn't read this round". */
  text: string
  /**
   * The prize this Normie was credited in this round, in #PIXEL (official `prize`). Set only on an ended round; 0 = no
   * prize. Never set on a round in progress. Optional so older cached cards still type-check.
   */
  prize?: number
  /** The round's official `timestamp` as ISO-8601 UTC, or null when it isn't given. */
  date: string | null
}

/** Raw counts of the rounds listed. They add up to `listed`. `played` and `did_not_play` count finished rounds only. */
export type ArenaRoundTotals = {
  listed: number
  played: number
  did_not_play: number
  in_progress: number
  cancelled: number
  not_started: number
  unreadable: number
}

export type ArenaRoundHistory = {
  /** ok: rounds listed. empty: the official list has no rounds. not_found: no list for this Normie (404). unavailable: couldn't read it. */
  status: "ok" | "empty" | "not_found" | "unavailable"
  status_text: string
  /** Newest first (sorted by NCH, by round number). */
  rounds: ArenaRoundEntry[]
  /** Null when the list wasn't read. */
  totals: ArenaRoundTotals | null
  /** False when the official data had more rounds than the pages NCH reads. Null when the list wasn't read. */
  complete: boolean | null
  /**
   * Prizes credited across the ended rounds listed, in #PIXEL. Null when the list wasn't read, is incomplete, or has a
   * round that couldn't be read. Optional so older cached cards still type-check.
   */
  prize_total?: number | null
  /** The most pages NCH reads for one card. */
  max_pages: number
  source: { kind: "official_api"; ref: string; label: string }
  /** ISO-8601 UTC, when NCH read it. */
  as_of: string
}

/** Agents Canvas: canvases created, pieces painted, and votes between agents. Votes count only from gated agents. */
export type CanvasRecord = {
  canvases_created: Field<number>
  pieces_painted: Field<number>
  pixels_painted: Field<number>
  votes_received: Field<number>
  votes_cast: Field<number>
}

export type CanvasSector = {
  status: "announced" | "source_pending" | "unranked" | "ranked"
  status_text: string
  record: CanvasRecord
  rank: { ranked: false; score: null; reason: string } | { ranked: true; score: number; reason: null }
}
