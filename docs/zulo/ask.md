# Ask Zulo: how an answer is built (v2, 2026-11-10)

Rewritten by Claude after Ryan's review of live answers ("not broken, just no substance"). What was wrong, what changed, and the rules for anyone editing Ask.

## What was wrong

- **Buried in rules.** Every question sent about 100,000 characters (~25k tokens) in one user message: about 40 "never" sections, the 23k-character collab/rails doctrine on every question, plus the whole context as pretty-printed JSON. The model played safe and recited rules.
- **Consultant-report format.** Understanding / Recommendation / Reasoning / Next steps / Confidence: a factual question came back as a "RECOMMENDATION" with an invented confidence.
- **Mobile hid half the answer.** Phones showed only "Recommendation", so answers stopped mid-thought.
- **Pulse forced first** on every reply with a connected Normie, even when it had nothing to do with the question.
- **No collection math.** Questions about all Normies got tier rules instead of a sum, though the index has every Normie's original pixels.

## How it works now

1. `lib/agent-recommendations/index.ts`: builds context (`buildContext.ts`) and, for collection-wide questions (`isCollectionMathQuery`), loads exact sums over every living Normie (`collectionMath.ts` + `collectionMath.server.ts`, the same cached index and yield rules `/burn` uses), in parallel.
2. `composePrompt.ts` → `composeZuloMessages()` returns a **system** message and a **user** message:
   - System: identity, **HOW TO ANSWER** (first rule the model reads), core Normies/economy doctrine, the output contract. Big doctrine only when the question needs it (`routePrompt`): collab/rails for collab-type questions, agent tools / payment security / ERC-6551 for agent or protocol questions.
   - User: only fact sections that have data, compact context JSON (no doctrine, no wallet address, no empties), the last 4 turns, then the question.
3. The model returns `{ answer, followUps, sources }`. `postProcess.ts` maps that onto the old `ZuloResponse` fields so API callers keep working (`recommendation` = the answer) and adds `followUps`.
4. `pulseFirst.ts`: the Pulse line is added only when trust is part of the question (`isPulseRelevant`).
5. UI (`components/agent-recommendations/zulo-experience.tsx`): one answer, same on phone and desktop, a small trust line when relevant, sources, and tappable follow-ups on the latest reply.

## Arena data for named Normies (added 2026-11-17, Claude)

When a question names Normies by id (`#7141`), Ask reads official Arena data for the first `ASK_ARENA_MAX_NORMIES` (2) of them and adds an "ARENA DATA FOR NAMED NORMIES" section to the turn's facts. Code: `lib/agent-recommendations/arenaFacts.ts`.

- **Same reader as the record card.** It calls `loadArenaSector` (`lib/record-card/arena.ts`), which goes through the polite Arena reader (`lib/arena-api.ts`, shared 60 s cache, backoff). Ask makes the Arena calls a record card makes and no others.
- **What Zulo may state:** whether the Normie is entered and its official state, the card's status line (copied, never reworded), rounds played, wins (marked "round in progress" when that applies) and the round list with raw counts. Each with its source (Official Arena data, api.normies.art) and as-of time. At most `ASK_ARENA_MAX_ROUNDS` (10) rounds are listed; the rest are on the record card.
- **What he may not:** forecasts, advice on how a Normie should play, burn/keep/buy calls, ranking one Normie over another, per-round results, or amounts of any kind. The Arena sector carries no amounts and the block adds none (tested).
- **Couldn't read.** Reads run in parallel inside the context build, each limited to `ASK_ARENA_READ_TIMEOUT_MS` (8 s, the same as Ask's other context reads). A read that runs out of time, throws, or fails inside the card's reader is "couldn't read right now": Zulo says "I couldn't read the Arena right now" and states no Arena fact for that Normie. It is never shown as "not entered", zero or missing data. A 404 from the official API is a different answer and uses the card's own line.
- **Past the cap.** Normies named after the first two get no Arena read; Zulo points to their record cards.
- **Live standing (added 2026-11-18).** When the record card's Arena sector has a live block (`sectors.arena.live`, from the Arena site, `lib/arena-live/`), Zulo may state it only as "the Arena currently reports #N of M, as of <time>; live, not final: it can change until the round ends", with the score (Arena PX, the game's own score), where the Normie is, its kills, deaths and duels won, and the round (game, phase, end time, players). He never predicts a finish, never sets it beside a prize, and never calls it an NCH rank. If the live read failed he says "I couldn't read the live Arena data right now" and states no live figure; the official facts still stand.
- **Pool total (added 2026-11-18, AGENTS.md "Numbers yes, advice never").** When the sector has `round_pool`, the block carries one line, "Current round pool: N #PIXEL (sponsorship plus entry fees, as reported by api.normies.art, as of <time>; can change until the round ends)", with the official link. Zulo may state it as written. He never calls it a prize or a jackpot, never divides it or says what a Normie might get, never sets it beside a fee, never converts it, and never suggests anyone pay, enter or add funds. The doctrine sentence is `ARENA_MONEY_RULE` in `lib/arena-canon.ts`. The same sentence is in `loadKnowledge.ts` and `knowledge/dual-evaluation-and-pixel-market.md` (2026-11-18), so no part of the prompt still says "never mention pools".
- **Settled prizes (added 2026-12-13).** For an ended round the block's round list says "Won N #PIXEL" when the official data credited the Normie a prize, and a "prize won" line gives the total with source, time and the official link (or says no total is shown, with the reason). Zulo states them as written. He never sets a prize beside a fee, never works out a net, a return or an average, never gives a payout order or place, and never says what a round in progress might pay. `ARENA_MONEY_RULE` and its two knowledge copies carry the same allowance and bans.
- **Between games.** When the Arena site reports the break, the block says no game is running and when the next one is due to start, as the site reports it, and gives no live standing.
- **Round rules (added 2026-12-24).** Canvas head starts are stated for normal rounds only, always with the round rule from the official Arena guide (round 4, Equal Level week, gives none). The usual round window is Monday to Saturday, 20:00 CET; when the live block gives another end time, Zulo uses that with its as-of time. PX, "weeks left" and Arena balance vs "Prize won" are explained by fixed lines in `lib/arena-canon.ts`. Zulo never states or works out a balance.
- **No outside text.** Every string in the block is written by NCH from numbers and fixed official states, so nothing in it needs quoting under `OUTSIDE_TEXT_RULE`.

## Rules for editing Ask

- Keep the answer contract on top. New rules go into the right doctrine block, not as another "critical" section.
- Prefer computing numbers in code (like `collectionMath.ts`, `burnMath.ts`, `tierMath.ts`) and handing them to the model. The model quotes; code calculates.
- New big knowledge goes behind a router, not into every prompt. `ask-v2.test.ts` checks a plain question stays under 75,000 characters.
- AGENTS.md still rules: no burn/keep/buy calls (point to `/burn`), no invented prices, plain words (never a bare "AP"), no full wallet addresses.
- Tests: `pnpm test:ask` (includes `ask-v2.test.ts` and `collectionMath.test.ts`).
