// Arena canon from the official entry page (mechanics, fee, schedule, Canvas table) and the Oct 23 article (type stats).
// Tables and the fee yes; prizes, pools, payouts never.
import assert from "node:assert/strict"
import { describe, it } from "node:test"
import fs from "node:fs"

import {
  ARENA_ENTER_SOURCE,
  ARENA_ENTRY,
  ARENA_FEE_LINE,
  ARENA_WIN_SHARE_LINE,
  ARENA_WIN_SHARE_SOURCE,
  ARENA_GAME_START_CHST,
  ARENA_GAME_WINDOW,
  ARENA_GAME_WINDOW_LINE,
  ARENA_GEAR_LINE,
  ARENA_HEAD_START_ROWS,
  ARENA_HEAD_STARTS,
  ARENA_MAY_CHANGE,
  ARENA_MONEY_RULE,
  ARENA_PLANNED_LAUNCH,
  ARENA_TYPES,
  arenaFactsBlock,
  arenaHeadStartFor,
  arenaHeadStartTableText,
  arenaLineFor,
  arenaCardFacts,
  arenaTypeStats,
  headStartBandLabel,
  headStartRowLabel,
  pixelsAttachedText,
  ARENA_GUIDE,
  ARENA_GUIDE_CHECKED,
  ARENA_GUIDE_SOURCE,
  arenaWatchUrl,
  ARENA_API_DOCS_SOURCE,
  ARENA_API_FACTS,
  arenaProfileUrl,
  arenaSkinImageUrl,
  ARENA_BALANCE_LINE,
  ARENA_HEAD_START_ROUND_NOTE,
  ARENA_HEAD_START_RULE,
  ARENA_PX_LINE,
  ARENA_ROUND_RULES_CHECKED,
  ARENA_WEEKS_LEFT_LINE,
} from "./arena-canon"
import { ARENA_CANVAS_RANKS } from "./normies-canon"

const NEVER = /prize|pool|payout|reward(?!s? for)|winnings|\bodds\b|\bETH\b|\$\d|earn(?:s|ed|ings)? (?:#PIXEL|PIXEL|ETH)|\bprofit\b|\btrading\b/i

describe("tables match the official sources", () => {
  it("type stats stay the article's published numbers", () => {
    assert.deepEqual(
      ARENA_TYPES.map((t) => [t.type, t.health, t.damageDealt, t.damageTakenFromMonsters]),
      [
        ["Zombie", 175, "×1.30", "−35%"],
        ["Agent", 150, "×1.18", "−28%"],
        ["Alien", 130, "×1.06", "−21%"],
        ["Cat", 115, "×0.94", "−14%"],
        ["Human", 100, "×0.82", "−7%"],
      ],
    )
  })
  it("band-start head starts still use #161's rank bands and names (ARENA_CANVAS_RANKS)", () => {
    const fromCanon = ARENA_CANVAS_RANKS.map((r) => [r.fromLevel, r.name])
    assert.deepEqual(ARENA_HEAD_STARTS.map((h) => [h.fromLevel, h.rank]), fromCanon)
    assert.deepEqual(ARENA_HEAD_STARTS.map((h) => [h.fromLevel, h.rank]), [
      [1, "Blank"], [2, "Sketched"], [10, "Inked"], [25, "Painted"], [50, "Gilded"], [100, "Masterwork"], [150, "Level 150+ (top Arena rank)"],
    ])
  })
  it("the official Canvas table has every published milestone, #PIXEL attached and health bonus", () => {
    assert.deepEqual(
      ARENA_HEAD_START_ROWS.map((r) => [r.fromLevel, r.rank, r.pixelsAttached, r.health, r.extra ?? "", r.headStart]),
      [
        [1, "Blank", 0, "base", "", "base"],
        [2, "Sketched", 10, "+8%", "", "+8% health"],
        [3, "Sketched", 20, "+13%", "", "+13% health"],
        [5, "Sketched", 40, "+19%", "", "+19% health"],
        [10, "Inked", 90, "+28%", "", "+28% health"],
        [15, "Inked", 140, "+32%", "", "+32% health"],
        [20, "Inked", 190, "+36%", "", "+36% health"],
        [25, "Painted", 240, "+39%", "", "+39% health"],
        [35, "Painted", 340, "+43%", "", "+43% health"],
        [50, "Gilded", 490, "+47%", "", "+47% health"],
        [60, "Gilded", 590, "+49%", "", "+49% health"],
        [75, "Gilded", 740, "+52%", "", "+52% health"],
        [100, "Masterwork", 990, "+55%", "", "+55% health"],
        [120, "Masterwork", 1_190, "+57%", "", "+57% health"],
        [150, "Level 150+ (top Arena rank)", 1_490, "+60%", "Laser", "+60% health plus Laser"],
      ],
    )
    assert.equal(pixelsAttachedText(1_490), "1,490")
    assert.equal(pixelsAttachedText(1_190), "1,190")
    assert.equal(arenaHeadStartFor(12)!.fromLevel, 10)
    assert.equal(arenaHeadStartFor(12)!.headStart, "+28% health")
    assert.equal(arenaHeadStartFor(149)!.fromLevel, 120)
    assert.equal(arenaHeadStartFor(149)!.rank, "Masterwork")
    assert.equal(arenaHeadStartFor(1000)!.fromLevel, 150)
    assert.equal(arenaHeadStartFor(0), null)
    assert.match(ARENA_GEAR_LINE, /Sword, Armour, Boots, Tonics/)
  })
  it("never uses the official page's top-band name that is confusable with the award contract", () => {
    const corpus = [
      JSON.stringify(ARENA_HEAD_START_ROWS),
      JSON.stringify(ARENA_HEAD_STARTS),
      arenaHeadStartTableText(),
      arenaFactsBlock(),
      arenaLineFor("Human", 151) ?? "",
      JSON.stringify(arenaCardFacts("Human", 151)),
    ].join("\n")
    assert.doesNotMatch(corpus, /Legendary/)
    assert.match(corpus, /Level 150\+ \(top Arena rank\)/)
  })
})

describe("mechanics match the official Arena guide and entry page (checked 2026-11-17)", () => {
  it("guide: 200 on the map from a random draw, refills to Normies that haven't walked in, 15-minute rest then back in line in the order they finish resting (re-read 2026-12-26), who plays, the Hive's Normies, no steering; entry page: paid week comes back, opt-in timing", () => {
    const entry = ARENA_ENTRY.join("\n")
    assert.match(entry, /200 Normies are on the map at once; the game opens with a random draw of 200/)
    assert.match(entry, /When one falls, a Normie that hasn't walked in yet takes its seat first/)
    assert.match(entry, /A fallen Normie rests 15 minutes at the Hive and keeps its PX, then goes back in line \(first to finish resting, first back in\) until a seat frees up and nobody new is waiting/)
    assert.match(entry, /Every registered Normie plays a free round; in a paid round, every Normie whose Arena balance covers the entry plays; there is no limit per wallet \(enter as many Normies as you hold\)/)
    assert.doesNotMatch(entry, /8 per wallet|up to 8\b/) // the cap was removed after games 1 and 2 (official guide and entry page, checked 2026-12-01)
    assert.match(entry, /The Hive's own Normies fill empty space on the map; a round player always gets a seat before them/)
    assert.match(entry, /If a paid week never walks in, it comes back/)
    assert.doesNotMatch(entry, /another is drawn at random|so every Normie opted in plays|back into the draw|walks in again at random/i)
    assert.match(entry, /Opt in any time before Monday 20:00 CET; during a game, it's for next week/)
    assert.match(entry, /the NFT never leaves your wallet/)
    assert.match(entry, /Nobody steers a Normie; each one decides for itself/)
    assert.match(entry, /ERC-8004/)
    assert.doesNotMatch(entry, /first come|first-come|FIFO|next in line|8 hours|8-hour|walks in at dawn|prize|pool\b|payout/i)
    // narrate.ts reads indexes 3 and 4.
    assert.match(ARENA_ENTRY[3], /^200 Normies are on the map/)
    assert.match(ARENA_ENTRY[4], /^When one falls/)
  })
  it("guide lines: level formula (not a record), gear levels, power ladder, death, ranking rule, decisions, watch link; no prizes", () => {
    const g = ARENA_GUIDE.join("\n")
    assert.equal(ARENA_GUIDE_SOURCE, "https://arena.normies.art/world/guide")
    assert.equal(ARENA_GUIDE_CHECKED, "2026-11-17")
    assert.match(g, /Canvas level = #PIXEL attached ÷ 10 \+ 1; it sets a Normie's starting health and gear in a normal round \(see the round rule\), and it is not an Arena record/)
    assert.match(g, /swords at 3, 10, 35 and 100; armour at 5, 25 and 75; boots at 15 and 50; tonics at 20, 60 and 120; only the level-150 top band starts with the laser/)
    assert.match(g, /Zombie > Agent > Alien > Cat > Human \(health 175 \/ 150 \/ 130 \/ 115 \/ 100\)/)
    assert.match(g, /empty purse, keeping its story, reputation, friends and grudges/)
    assert.match(g, /spending, losing a duel or dying never lowers it/)
    assert.match(g, /Levanto Sage/)
    assert.match(g, /arena\.normies\.art\/world\/pixel\?follow=<id>/)
    assert.doesNotMatch(g, /prize|pool\b|payout|winnings|reward|earn #PIXEL|Legendary/i)
    assert.equal(arenaWatchUrl(7141), "https://arena.normies.art/world/pixel?follow=7141")
    assert.equal(arenaProfileUrl(7141), "https://arena.normies.art/world/normie/7141")
    assert.equal(arenaSkinImageUrl(7141), "https://arena.normies.art/api/world/skin/png?id=7141")
  })
  it("official API facts: states, next-round rule, round statuses, and that NCH shows PX and standing only as the Arena site's live standing; no money", () => {
    const f = ARENA_API_FACTS.join("\n")
    assert.equal(ARENA_API_DOCS_SOURCE, "https://api.normies.art/llms.txt")
    assert.match(f, /not registered; active \(plays every free round, and paid rounds while topped up\); short \(sat out a paid round; plays free rounds until topped up\); cleared \(burned and out of the game\)/)
    assert.match(f, /registered while a round is open plays from the next round/)
    assert.match(f, /upcoming, open, ended or cancelled/)
    assert.match(f, /kept by the Arena app, not the official API; NCH shows them only as the Arena site's live standing, with the read time, never as a final result/)
    assert.doesNotMatch(f, /prize|pool\b|payout|refund|winnings|balance|\d+ #PIXEL/i)
    const b = arenaFactsBlock()
    assert.match(b, /From the official API docs \(https:\/\/api\.normies\.art\/llms\.txt, read 2026-11-17; may change\):/)
  })
  it("the guide's numbers still match NCH's tables: type health and power order, and its head-start rows", () => {
    assert.deepEqual(ARENA_TYPES.map((t) => [t.type, t.health]), [["Zombie", 175], ["Agent", 150], ["Alien", 130], ["Cat", 115], ["Human", 100]])
    const guideHealth: Array<[number, string]> = [[2, "+8%"], [10, "+28%"], [35, "+43%"], [60, "+49%"], [100, "+55%"], [150, "+60%"]]
    for (const [level, health] of guideHealth) assert.equal(ARENA_HEAD_START_ROWS.find((r) => r.fromLevel === level)?.health, health, `level ${level}`)
    assert.equal(ARENA_HEAD_START_ROWS.find((r) => r.extra === "Laser")?.fromLevel, 150)
  })
  it("the game window includes the official CET hours and the Guam clock", () => {
    assert.equal(ARENA_GAME_WINDOW, "Monday 20:00 CET to Saturday 20:00 CET")
    assert.equal(ARENA_GAME_START_CHST, "Mon Nov 16, 20:00 CET (Tue Nov 17, 5 AM ChST)")
    assert.equal(ARENA_GAME_WINDOW_LINE, `A game normally runs ${ARENA_GAME_WINDOW}; if the Arena site shows another end time for the current round, go by that. Game 1 started ${ARENA_GAME_START_CHST}`)
  })
})

describe("facts only: never prizes, pools, payouts, ETH or dollars", () => {
  it("fee line", () => {
    assert.equal(
      ARENA_FEE_LINE,
      "The first 2 weeks in the Arena are free for every Normie; after that, a week of play costs 1 #PIXEL per Normie, however often it falls",
    )
    assert.doesNotMatch(ARENA_FEE_LINE, NEVER)
  })
  it("Level has no cap: Levels 150 and up share the top head start (GrokBot review of #162)", () => {
    const b = arenaFactsBlock()
    assert.match(b, /Levels 150 and up share the top head start/)
    assert.doesNotMatch(b, /up to 150/)
    assert.equal(headStartBandLabel(ARENA_HEAD_STARTS[ARENA_HEAD_STARTS.length - 1]), "Level 150+ (top Arena rank)")
    assert.equal(headStartBandLabel(ARENA_HEAD_STARTS.find((h) => h.fromLevel === 10)!), "Level 10+ (Inked)")
    assert.equal(headStartRowLabel(ARENA_HEAD_START_ROWS.find((h) => h.fromLevel === 15)!), "Level 15 (Inked)")
  })
  it("the Ask block states official-page facts and forbids the rest", () => {
    const b = arenaFactsBlock()
    assert.match(b, /seats, rest, who plays and the guide lines: the official Arena guide, https:\/\/arena\.normies\.art\/world\/guide; fee, schedule and Canvas table: the official Arena entry page, https:\/\/arena\.normies\.art\/world\/enter/)
    assert.match(b, /From the official Arena guide \(https:\/\/arena\.normies\.art\/world\/guide, checked 2026-11-17; may change\):/)
    assert.match(b, /- Canvas level = #PIXEL attached ÷ 10 \+ 1; it sets a Normie's starting health and gear in a normal round \(see the round rule\), and it is not an Arena record\./)
    assert.match(b, /type stats: normiesART's Arena article, Oct 23, 2026/)
    assert.equal(ARENA_PLANNED_LAUNCH, "2026-11-16")
    assert.match(b, /- Status: Arena is live \(status line above\)\. Opt in any time before Monday 20:00 CET; during a game, it's for next week\. Being registered is not a record: a Normie has a record only after it plays a round/)
    assert.match(b, /- Where to enter: the official Arena site \(https:\/\/arena\.normies\.art\)\. NCH does not handle opt-in and cannot enter anyone\./)
    assert.doesNotMatch(b, /Coming Soon|Planned launch/)
    const rules = b.split("Rules for these facts:")[1]
    assert.match(rules, /Arena is not the Pixel Market/)
    assert.match(rules, /NCH does not handle opt-in and cannot enter, register or steer anyone/)
    assert.match(b, /A game normally runs Monday 20:00 CET to Saturday 20:00 CET; if the Arena site shows another end time for the current round, go by that\. Game 1 started Mon Nov 16, 20:00 CET \(Tue Nov 17, 5 AM ChST\)/)
    assert.match(b, /200 Normies are on the map at once; the game opens with a random draw of 200/)
    assert.match(b, /When one falls, a Normie that hasn't walked in yet takes its seat first/)
    assert.match(b, /A fallen Normie rests 15 minutes at the Hive and keeps its PX/)
    assert.match(b, /If a paid week never walks in, it comes back/)
    assert.doesNotMatch(b, /another is drawn at random|so every Normie opted in plays/i)
    assert.match(b, /a head start, not a guarantee/)
    assert.match(b, /A head start is not a guarantee/)
    assert.ok(b.includes(ARENA_ENTER_SOURCE))
    assert.ok(b.includes(ARENA_MAY_CHANGE))
    // Replaces the pinned "Never mention prizes, a prize pool, payouts" (AGENTS.md "Numbers yes, advice never", 2026-11-18).
    assert.ok(b.includes(ARENA_MONEY_RULE))
    for (const must of ["only when it is in your context", "source, as-of time and official link", "Never predict an outcome", "what any one Normie might get or its part of a pool", "never do returns math or set a fee against a pool", "never convert #PIXEL to ETH or dollars", "never state a wallet's balance or winnings", "never suggest that anyone pay, enter or add funds"]) {
      assert.ok(ARENA_MONEY_RULE.includes(must), must)
    }
    const facts = b.split("Rules for these facts:")[0]
    assert.doesNotMatch(facts, NEVER)
    assert.doesNotMatch(facts, /OpenSea|Pixel Market/)
    assert.doesNotMatch(b, /first come|first-come|FIFO|next in line|8 hours|8-hour|walks in at dawn/i)
  })
  it("a line for one Normie", () => {
    const line = arenaLineFor("Cat", 12)!
    assert.match(line, /^Cat: 115 health/)
    assert.match(line, /Level 12 \(Inked\) head start: \+28% health \(official table at Level 10, 90 #PIXEL attached\)/)
    assert.match(line, /a head start, not a guarantee/)
    assert.match(line, /head start per the official Arena entry page/)
    assert.match(line, /type stats per normiesART's Arena article, Oct 23, 2026, closed-beta data/)
    assert.ok(line.includes(ARENA_HEAD_START_ROUND_NOTE))
    assert.ok(!arenaLineFor("Cat", null)!.includes(ARENA_HEAD_START_ROUND_NOTE), "no head start, no round note")
    assert.doesNotMatch(line, NEVER)
    assert.equal(arenaLineFor(null, null), null)
    assert.equal(arenaTypeStats("zombie")!.health, 175)
  })
})

describe("record card lines", () => {
  it("type and head start, short value plus the official-table row", () => {
    const f = arenaCardFacts("Cat", 12)
    assert.deepEqual(f.type, { value: "Cat, 115 health", note: "Damage dealt ×0.94 · damage taken from monsters −14% · speed fastest (+14%). Nine lives: 1 in 5 hits on a Cat misses" })
    assert.deepEqual(f.headStart, { value: "+28% health", note: "Level 12: Level 10+ (Inked); official table at Level 10 is 90 #PIXEL attached, +28% health" })
    assert.deepEqual(arenaCardFacts("Human", 1).headStart, { value: "base", note: "Level 1: Level 1+ (Blank); official table at Level 1 is 0 #PIXEL attached, base" })
    assert.equal(arenaCardFacts("Human", 151).headStart!.note.startsWith("Level 151: Level 150+ (top Arena rank)"), true)
    assert.match(arenaCardFacts("Human", 151).headStart!.note, /1,490 #PIXEL attached, \+60% health plus Laser/)
    assert.deepEqual(arenaCardFacts(null, null), { type: null, headStart: null })
    const unknownType = arenaCardFacts(null, 31)
    assert.equal(unknownType.type, null)
    assert.deepEqual(unknownType.headStart, { value: "+39% health", note: "Level 31: Level 25+ (Painted); official table at Level 25 is 240 #PIXEL attached, +39% health" })
    assert.doesNotMatch(JSON.stringify(arenaCardFacts("Zombie", 160)), NEVER)
  })
  it("the record page shows them in the Arena section with the official entry page and 'may change', not on the share image", async () => {
    const page = fs.readFileSync("app/record/[tokenId]/page.tsx", "utf8")
    assert.match(page, /arenaCardFacts\(identity\.type\?\.value \?\? null, identity\.level\.value\)/)
    assert.doesNotMatch(page.slice(page.indexOf("arenaCardFacts(")), /^[^\n]*mint_type/)
    assert.match(page, /ARENA_ENTER_SOURCE/)
    assert.match(page, /the official Arena entry page/)
    assert.match(page, /\{ARENA_MAY_CHANGE\}\. A head start, not a guarantee\./)
    assert.match(page, /label="Head start \(normal rounds\)"/)
    assert.match(page, /\{ARENA_HEAD_START_ROUND_NOTE\}, per/)
    assert.match(page, /\{ARENA_ARTICLE\.publishedText\}, closed-beta data\)/)
    assert.match(page, /\{ARENA_BALANCE_LINE\}\. \{ARENA_WEEKS_LEFT_LINE\}\./)
    assert.match(fs.readFileSync("app/burn/page.tsx", "utf8"), /\{ARENA_HEAD_START_ROUND_NOTE\}\. A head start, not a guarantee/)
    for (const f of ["app/record/[tokenId]/opengraph-image.tsx", "lib/record-card/og-art.tsx", "lib/record-card/share-image.ts"]) {
      if (fs.existsSync(f)) assert.doesNotMatch(fs.readFileSync(f, "utf8"), /arena-canon|arenaCardFacts/, f)
    }
  })
})

describe("who wins, by round (official Arena guide; game 3 per normiesART's announcement)", () => {
  it("top 33% win from game 4; the 1 #PIXEL entry back was game 3 only; sourced, a rule never an amount", () => {
    assert.equal(
      ARENA_WIN_SHARE_LINE,
      "From game 4, the top 33% of the Normies that walked in win, ranked by the PX they earned that round; the official Arena guide has the current split. Game 3 (the first paid game, starting Mon Dec 7, 2026) also had 33%, but only there did 23% just get their 1 #PIXEL entry back. Games 1 and 2 (free) had 10% winners",
    )
    assert.equal(ARENA_WIN_SHARE_SOURCE, "https://x.com/normiesart/status/2127421908660437294")
    assert.doesNotMatch(ARENA_WIN_SHARE_LINE, NEVER) // no prizes, pools, ETH, dollars or earnings language
    assert.doesNotMatch(ARENA_WIN_SHARE_LINE, /\d+\s*#PIXEL(?! entry)|10,?000|\$/) // no amounts beyond the 1 #PIXEL entry
    const block = arenaFactsBlock()
    assert.ok(block.includes(ARENA_WIN_SHARE_LINE))
    assert.ok(block.includes(ARENA_WIN_SHARE_SOURCE))
    assert.match(block, /Who wins \(per the official Arena guide, https:\/\/arena\.normies\.art\/world\/guide, checked 2026-12-24; game 3 per normiesART's announcement/)
    assert.doesNotMatch(block, /another 23% get their/)
  })
})

describe("round rules, PX, weeks left and balance (2026-12-24)", () => {
  const block = arenaFactsBlock()
  it("the Equal Level rule is tied to round 4 by number, so it stays true once round 5 starts", () => {
    assert.equal(ARENA_ROUND_RULES_CHECKED, "2026-12-24")
    assert.match(ARENA_HEAD_START_RULE, /check the current round's rule on the official Arena guide/)
    assert.match(ARENA_HEAD_START_RULE, /In round 4 only \(Equal Level week, from Mon Dec 21, 2026\), Canvas level gives no head start/)
    assert.match(ARENA_HEAD_START_RULE, /so type still matters\. Level boosts return after round 4$/)
    for (const s of [ARENA_HEAD_START_RULE, ARENA_HEAD_START_ROUND_NOTE]) assert.doesNotMatch(s, /this week|right now|currently|today/i)
    assert.ok(block.includes(ARENA_HEAD_START_RULE))
  })
  it("every place that prints a Canvas head start also says which rounds it applies to", () => {
    assert.ok(arenaHeadStartTableText().includes(ARENA_HEAD_START_ROUND_NOTE))
    assert.match(block, /Head start by Canvas level, normal rounds only/)
    assert.match(block, /Whenever you mention a Canvas head start, also give the round rule/)
  })
  it("no single round's end time is hardcoded", () => {
    assert.doesNotMatch(block, /Dec(?:ember)? 27|Sunday/i)
  })
  it("PX is the round score, #PIXEL is not, and nobody calls #PIXEL a token", () => {
    assert.match(ARENA_PX_LINE, /the PX a Normie earns in a round decides its place in that round\. #PIXEL is what the Arena entry and any prizes are counted in/)
    assert.doesNotMatch(ARENA_PX_LINE, /token/i)
    assert.ok(block.includes(ARENA_PX_LINE))
  })
  it("weeks left = weeks the Arena balance covers; a balance is not a prize total; no nudge to add funds", () => {
    assert.match(ARENA_WEEKS_LEFT_LINE, /weeks of play that Normie's Arena balance covers, not the time left in the round/)
    assert.match(ARENA_BALANCE_LINE, /"Prize won" counts only what it was credited in rounds that have ended/)
    assert.match(ARENA_BALANCE_LINE, /NCH shows no balances/)
    for (const s of [ARENA_WEEKS_LEFT_LINE, ARENA_BALANCE_LINE]) {
      assert.ok(block.includes(s))
      assert.doesNotMatch(s, /top up|add funds|deposit|buy|\d/i)
    }
  })
})

describe("copy lock on arena canon", () => {
  it("user-facing arena strings never use banned wording", () => {
    const corpus = [
      ARENA_ENTRY.join("\n"),
      ARENA_FEE_LINE,
      ARENA_WIN_SHARE_LINE,
      ARENA_MAY_CHANGE,
      ARENA_GAME_WINDOW_LINE,
      arenaHeadStartTableText(),
      arenaFactsBlock().split("Rules for these facts:")[0],
      arenaLineFor("Cat", 12) ?? "",
      JSON.stringify(arenaCardFacts("Zombie", 160)),
    ].join("\n")
    assert.doesNotMatch(corpus, /OpenSea/)
    assert.doesNotMatch(corpus, /Pixel Market/)
    assert.doesNotMatch(corpus, /Legendary/)
    assert.doesNotMatch(corpus, /walks in at dawn|8 hours|8-hour|first come|first-come|FIFO|next in line/i)
    // Build the earlier planned-date needles without writing those words as a literal in this test.
    const month = "Nov"
    const earlier = [`${month}ember 15`, `${month} 15`]
    for (const s of earlier) assert.equal(corpus.includes(s), false, s)
  })
})
