import { describe, expect, it } from "vitest";
import { TEXT } from "../src/chat/text.ts";
import { deckLine, sourceNote } from "../src/chat/data.ts";
import { createEngine, createSearch, logit, type Collection, type Deck, type ModelFile } from "../src/engine/index.ts";
import { appFor, levelsNote, usualLevel } from "../src/lib/app.ts";
import { readStats, type LiveData } from "../src/lib/live.ts";
import { DEFAULT_SETTINGS } from "../src/lib/settings.ts";
import { sampleBattles, sampleEngineData, samplePlayer, sampleStats } from "../src/lib/sample.ts";
import { collection, engine, id, ids } from "./helpers.ts";
import { free, HOG, known } from "./tools.ts";

const trained: ModelFile = { ...sampleEngineData.model, trainedTo: "2026-12-20T00:00:00Z" };
const odds = (percent: number) => logit(percent / 100);
/** Every card the player has, on one level. */
const all = (level: number): Collection => new Map([...collection].map(([card, c]) => [card, { ...c, level }]));

describe("a deck that hardly anyone plays", () => {
  const careful = createEngine({ ...sampleEngineData, model: trained });
  const own = createSearch(careful, { collection }).recommend().decks.filter((d) => d.experimental);
  it("keeps only a part of its lead, and a known deck all of it", () => {
    expect(own.length).toBeGreaterThan(0);
    for (const { deck, metrics } of own) {
      const plain = engine.metrics(deck).winRate;
      expect(plain).toBeGreaterThan(50);
      expect(odds(metrics.winRate) / odds(plain)).toBeCloseTo(careful.ownTrust, 1);
      expect(careful.metrics(deck, collection)).toEqual(metrics);
    }
    for (const deck of known) expect(careful.metrics(deck).winRate).toBe(engine.metrics(deck).winRate);
  });
  it("keeps less in Ranked, and the least in the highest leagues", () => {
    const [{ deck }] = own as [(typeof own)[0]];
    const part = (group: "ladder" | "ranked" | "top") => {
      const [doubting, plain] = [trained, sampleEngineData.model].map((model) => createEngine({ ...sampleEngineData, model, group }));
      return odds(doubting!.metrics(deck).winRate) / odds(plain!.metrics(deck).winRate);
    };
    expect(part("top")).toBeCloseTo(0.5, 1);
    expect(part("top")).toBeLessThan(part("ranked"));
    expect(part("ranked")).toBeLessThan(part("ladder"));
  });
  it("does not look better than it was when it is weak", () => {
    const weak = free(ids("Hog Rider, Golem, Royal Giant, Balloon, Rocket, Arrows, Musketeer, Baby Dragon"));
    if (engine.metrics(weak).winRate < 50) expect(careful.metrics(weak).winRate).toBe(engine.metrics(weak).winRate);
    else throw new Error("choose a weaker deck");
  });
  it("has matchups that average to its win rate, also against chosen decks", () => {
    const [{ deck, metrics }] = own as [(typeof own)[0]];
    const games = careful.field.reduce((n, f) => n + f.meta.games, 0);
    const found = careful.matchups(deck, collection);
    const mean = careful.field.reduce((n, f) => n + (f.meta.games / games) * found.find((m) => m.deck === f.deck)!.winRate, 0);
    expect(mean).toBeCloseTo(metrics.winRate, 9);
    const rival = careful.field[0]!.deck;
    expect(odds(careful.against([rival])(deck).mean) / odds(engine.against([rival])(deck).mean)).toBeCloseTo(engine.against([rival])(deck).mean > 50 ? careful.ownTrust : 1, 9);
  });
});

describe("a win rate with the player's own levels", () => {
  const model: ModelFile = { ...trained, levelWeight: 0.4, cardLevels: { [id("The Log")]: -0.02, [id("Hog Rider")]: 0.1 }, modes: { ranked: { scale: 1, level: 0.4 }, ladder: { scale: 1, level: 0 } } };
  const make = (group: "ranked" | "ladder", normalLevel: number | null = 14) => createEngine({ ...sampleEngineData, model, group, normalLevel });
  const deck = known[0] as Deck;
  it("is the one at equal levels for someone on the normal level", () => {
    const m = make("ladder").metrics(deck, all(14));
    expect(m).toMatchObject({ levelsIncluded: true, winRate: m.evenWinRate });
    expect(m.winRate).toBe(engine.metrics(deck).winRate);
    // A card the player does not have yet counts as normal.
    const without = new Map([...all(14)].filter(([card]) => card !== deck.cards[0]));
    expect(make("ladder").metrics(deck, without).winRate).toBe(m.winRate);
  });
  it("goes up and down with the levels, more in Ranked, and never because a level is higher", () => {
    const hog = free(HOG);
    const change = (group: "ranked" | "ladder", mine: Collection) => {
      const [m] = [make(group).metrics(hog, mine)];
      return odds(m.winRate) - odds(m.evenWinRate);
    };
    expect(change("ladder", all(15))).toBeGreaterThan(0.2);
    expect(change("ranked", all(15))).toBeGreaterThan(1.5 * change("ladder", all(15)));
    expect(change("ladder", all(13))).toBeLessThan(-0.2);
    const logOnly = new Map(all(14)).set(id("The Log"), { ...collection.get(id("The Log"))!, level: 16 });
    expect(change("ladder", logOnly)).toBe(0);
  });
  it("stops where nobody has seen what levels do", () => {
    const e = make("ranked", 8);
    expect(e.metrics(deck, all(16)).winRate).toBe(e.metrics(deck, all(15)).winRate);
    expect(e.levelGain(deck, id("Hog Rider"), all(15))).toBeGreaterThan(0);
  });
  it("leaves levels out when the model does not know them or nobody is asked about", () => {
    expect(make("ladder").metrics(deck).levelsIncluded).toBe(false);
    expect(make("ladder", null).metrics(deck, all(16))).toMatchObject({ levelsIncluded: false, winRate: engine.metrics(deck).winRate });
    expect(createEngine({ ...sampleEngineData, normalLevel: 14 }).normalLevel).toBeNull();
  });
  it("prefers decks with the cards someone levelled, but does not call every deck weak", () => {
    const e = make("ranked", 15);
    const strong = new Set(known.slice(0, 3).flatMap((d) => d.cards));
    const mine: Collection = new Map([...collection].map(([card, c]) => [card, { ...c, level: strong.has(card) ? 14 : 12 }]));
    const level = (d: Deck) => d.cards.reduce((n, card) => n + mine.get(card)!.level, 0) / d.cards.length;
    const { decks } = createSearch(e, { collection: mine }).recommend();
    expect(decks.length).toBeGreaterThanOrEqual(3);
    for (const d of decks.slice(0, 2)) {
      expect(d.metrics.winRate).toBeLessThan(d.metrics.evenWinRate);
      expect(level(d.deck)).toBeGreaterThan(13);
    }
  });
});

describe("what the levels are compared with", () => {
  const heights = (level?: number) => ({ ranked: [{ league: 3, from: 0, to: null, games: 5000, ...(level ? { level } : {}), decks: sampleStats.modes.ranked.decks }], ladder: [{ league: null, from: 0, to: null, games: 5000, ...(level ? { level } : {}), decks: sampleStats.modes.ranked.decks }] });
  const evaluation = {
    accuracy: 0.56, baselineAccuracy: 0.53, logLoss: 0.68, baselineLogLoss: 0.69, trainGames: 20000, testGames: 4000, testFrom: "2026-12-20T00:00:05Z", testTo: "2026-12-21T12:00:00Z",
    unseenDecks: { games: 1500, accuracy: 0.55 }, modes: { ranked: { games: 4000, accuracy: 0.56 }, ladder: { games: 0, accuracy: null } }, calibration: [],
  };
  const live = (level?: number): LiveData => {
    const found = heights(level);
    const stats = { ...sampleStats, modes: { ranked: { ...sampleStats.modes.ranked, heights: found.ranked }, ladder: { ...sampleStats.modes.ranked, heights: found.ladder } } };
    return {
      fetchedAt: "2026-12-21T21:00:00Z", player: { ...samplePlayer, currentPathOfLegendSeasonResult: { leagueNumber: 3, trophies: 0 } }, battles: sampleBattles, cards: [...sampleEngineData.cards],
      stats, model: { ...trained, sample: false, levelWeight: 0.4, evaluation }, training: null,
    };
  };
  const app = (mode: "ranked" | "ladder", level?: number) => appFor(live(level), { ...DEFAULT_SETTINGS, mode });
  it("is the league in Ranked, and the player's own usual level on Trophy Road", () => {
    const [ranked, ladder] = [app("ranked", 13.7), app("ladder", 13.7)];
    expect(ranked.engine.normalLevel).toBe(13.7);
    expect(levelsNote(ranked)).toContain("average level of 13.7 at League 3 (Master III)");
    expect(ladder.engine.normalLevel).toBe(usualLevel(ladder));
    expect(levelsNote(ladder)).toContain("the decks you play");
    // Statistics from before levels were counted say nothing about the league, so there they stay out.
    const older = app("ranked");
    expect(older.engine.normalLevel).toBeNull();
    expect(older.search.upgrades([known[0] as Deck])!.length).toBeGreaterThan(0);
    expect(app("ladder").engine.normalLevel).toBe(ladder.engine.normalLevel);
    for (const x of [older, appFor(null)]) expect(levelsNote(x)).toBe("It does not count your card levels.");
  });
  it("takes the usual level from the battles on Trophy Road, or from the deck that is ready", () => {
    const ranked = sampleBattles.filter((b) => b.type === "pathOfLegend");
    const battles = [...ranked.slice(0, 1), ...ranked.slice(1).map((b) => ({ ...b, type: "PvP" }))];
    const mean = (cards: { level: number; maxLevel: number }[]) => cards.reduce((n, c) => n + c.level + 16 - c.maxLevel, 0) / cards.length;
    expect(ranked.length).toBeGreaterThan(2);
    expect(usualLevel({ player: samplePlayer, battles })).toBeCloseTo(mean(battles.slice(1).flatMap((b) => b.team[0]!.cards)), 9);
    expect(usualLevel({ player: samplePlayer, battles: ranked })).toBeCloseTo(mean(samplePlayer.currentDeck), 9);
    expect(usualLevel({ player: { ...samplePlayer, currentDeck: [] }, battles: [] })).toBeNull();
  });
  it("is told in the chat and to the AI, with the win rate at equal levels next to it", () => {
    const mine = app("ranked", 13.7);
    const { deck } = mine.engine.metaDecks[0]!;
    const m = mine.engine.metrics(deck, mine.collection);
    expect(m.levelsIncluded).toBe(true);
    expect(sourceNote(mine)).toContain("with the card levels the player has now");
    expect(deckLine(mine, "x", deck)).toContain(`${m.winRate.toFixed(1)}% with the player's card levels (${m.evenWinRate.toFixed(1)}% at equal levels)`);
    expect(TEXT.en.rate(51, 80, 54)).toBe("Predicted win rate with your card levels: 51.0% (54.0% at equal levels), with confidence 80 out of 100.");
    expect(TEXT.en.rate(51, 80, null)).toBe("Predicted win rate at equal levels: 51.0%, with confidence 80 out of 100.");
    expect(TEXT.nl.rate(51, 80, 54)).toContain("met jouw kaartlevels");
  });
  it("is read from the statistics, and nonsense is refused", () => {
    const { stats } = live(13.7);
    expect(readStats(stats)?.modes.ranked.heights?.[0]?.level).toBe(13.7);
    const bad = structuredClone(stats) as unknown as { modes: { ranked: { heights: { level: unknown }[] } } };
    bad.modes.ranked.heights[0]!.level = "13";
    expect(readStats(bad)).toBeNull();
  });
});
