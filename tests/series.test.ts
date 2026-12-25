import { describe, expect, it } from "vitest";
import { capLevels, createSearch, DECK_SIZE, SERIES_LEAGUES, SERIES_SLOTS, type Collection } from "../src/engine/index.ts";
import { appFor, seriesApp, seriesSearch } from "../src/lib/app.ts";
import { runJob, type JobResult } from "../src/lib/jobs.ts";
import { DEFAULT_SETTINGS } from "../src/lib/settings.ts";
import { sampleBattles, sampleEngineData, samplePlayer, sampleStats } from "../src/lib/sample.ts";
import type { LiveData } from "../src/lib/live.ts";
import { randomCollections } from "./collections.ts";
import { collection, engine, ids } from "./helpers.ts";
import { followsWarRules, possible } from "./war.ts";

const data: LiveData = {
  fetchedAt: "2026-12-21T21:00:00Z", player: samplePlayer, battles: sampleBattles, cards: [...sampleEngineData.cards],
  stats: { ...sampleStats, sample: false }, model: null, training: null,
};
const app = appFor(data, { ...DEFAULT_SETTINGS, mode: "ranked" });
const series = (decks: 3 | 4, cap: number, from = app) => runJob(from, { type: "series", decks, cap }) as JobResult<"series">;
const decksOf = (result: JobResult<"series">) => ("decks" in result ? result.decks : []);
const sameLevels = (level: number): Collection => new Map([...collection].map(([id, card]) => [id, { ...card, level }]));

describe("Crown Series", { timeout: 60_000 }, () => {
  it("knows a cap for every league, never lower in a higher one", () => {
    const caps = SERIES_LEAGUES.map((l) => l.cap);
    expect(caps).toEqual([11, 11, 12, 12, 13, 13, 14, 15, 16]);
    expect(SERIES_LEAGUES.map((l) => l.league)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("brings levels above the cap down, and leaves the others and the forms alone", () => {
    const capped = capLevels(collection, 12);
    expect(capped.size).toBe(collection.size);
    for (const [id, card] of collection) expect(capped.get(id)).toEqual({ ...card, level: Math.min(12, card.level) });
    expect(Math.max(...[...capped.values()].map((c) => c.level))).toBe(12);
    expect(capLevels(collection, 16)).toEqual(collection);
  });

  it("makes three or four decks from the cards of the player, against the mode they play most", () => {
    for (const count of [3, 4] as const) {
      const decks = decksOf(series(count, 13));
      followsWarRules(decks, app.collection, 3, count);
      for (const d of decks) {
        const { winRate } = app.engine.metrics(d.deck, app.collection);
        expect(d.metrics.winRate).toBeCloseTo(winRate, 9);
      }
      const total = decks.map((d) => d.metrics.winRate);
      // Decks as strong as possible together do not leave one that nobody would play.
      expect(Math.min(...total)).toBeGreaterThan(44);
    }
    // The sample player mostly plays Ranked, so choosing another mode changes nothing.
    const before = decksOf(series(3, 13));
    const ladder = appFor(data, { ...DEFAULT_SETTINGS, mode: "ladder" });
    expect([ladder.mode, seriesApp(ladder).mode]).toEqual(["ladder", "ranked"]);
    expect(decksOf(series(3, 13, ladder))).toEqual(before);
    const climber = appFor({ ...data, battles: sampleBattles.filter((b) => b.type !== "pathOfLegend") });
    expect(seriesApp(climber).mode).toBe("ladder");
  });

  it("keeps win rates at equal levels, also where they count the player's own elsewhere", () => {
    const model = { ...sampleEngineData.model, levelWeight: 0.48 };
    const heights = [{ league: null, from: 0, to: null, games: 3000, level: 14, decks: sampleStats!.modes.ladder.decks }];
    const stats = { ...data.stats!, modes: { ...data.stats!.modes, ladder: { ...data.stats!.modes.ladder, heights } } };
    const climber = appFor({ ...data, stats, model, battles: sampleBattles.map((b) => (b.type === "pathOfLegend" ? { ...b, type: "PvP" } : b)) });
    expect(climber.engine.normalLevel).not.toBeNull();
    const there = seriesApp(climber);
    expect(there.engine.normalLevel).toBeNull();
    expect(seriesApp(there)).toBe(there);
    const decks = decksOf(series(3, 11, climber));
    followsWarRules(decks, climber.collection, 3, 3);
    for (const { deck, metrics } of decks) {
      expect(metrics.levelsIncluded).toBe(false);
      expect(metrics.winRate).toBeCloseTo(climber.engine.metrics(deck, climber.collection).evenWinRate, 9);
    }
  });

  it("can give nothing but popular decks", () => {
    const popular = appFor(data, { ...DEFAULT_SETTINGS, mode: "ranked", popular: true });
    for (const count of [3, 4] as const) {
      const decks = decksOf(series(count, 13, popular));
      expect(decks.length).toBeGreaterThan(0);
      expect(decks.length).toBeLessThanOrEqual(count);
      expect(new Set(decks.flatMap((d) => d.deck.cards)).size).toBe(decks.length * DECK_SIZE);
      for (const d of decks) expect(d).toMatchObject({ experimental: false, name: expect.any(String) });
    }
  });

  it("counts a level above the cap for nothing", () => {
    // With everything at the cap or above it, all cards are equal, however far apart they really are.
    const uneven: Collection = new Map([...collection].map(([id, card], i) => [id, { ...card, level: 11 + (i % 6) }]));
    const at = (mine: Collection, cap: number) => {
      const result = createSearch(engine, { collection: capLevels(mine, cap) }).war(3);
      return "decks" in result ? result.decks.map((d) => d.deck) : [];
    };
    expect(at(uneven, 11)).toEqual(at(sameLevels(11), 16));
    expect(at(uneven, 11)).not.toEqual(at(uneven, 16));
  });

  it("does not call a card too low that is at the cap", () => {
    // Eight cards at the top and the rest at level 11, as with someone who upgraded one deck.
    const uneven: Collection = new Map([...collection].map(([id, card], i) => [id, { ...card, level: i < DECK_SIZE ? 16 : 11 }]));
    const low = [...uneven.keys()].at(-1)!;
    const tooLow = (cap: number) => seriesSearch({ ...app, collection: uneven }, cap).tooLow(low);
    expect([11, 14, 15, 16].map(tooLow)).toEqual([false, false, true, true]);
  });

  it("leaves out excluded cards, and says when only those are the problem", () => {
    const excluded = ids("Hog Rider, The Log, Fireball");
    const without = appFor(data, { ...DEFAULT_SETTINGS, mode: "ranked", excluded });
    const used = decksOf(series(4, 11, without)).flatMap((d) => d.deck.cards);
    expect(used).toHaveLength(4 * DECK_SIZE);
    for (const id of excluded) expect(used).not.toContain(id);
    const mine = [...collection.keys()].slice(0, 26);
    const few: Collection = new Map(mine.map((id) => [id, collection.get(id)!]));
    const result = createSearch(engine, { collection: few, excluded: mine.slice(0, 4), slots: SERIES_SLOTS }).war(3);
    expect("short" in result && result.short.find((s) => s.need === "cards")).toMatchObject({ have: 22, want: 24 });
    expect("short" in result && result.withoutExcluded).toBe(possible(few, SERIES_SLOTS, 3));
  });

  it("makes three decks from a random collection or says why not", { timeout: 120_000 }, () => {
    const outcomes = randomCollections().slice(100, 124).map(({ mine }, n) => {
      const capped = capLevels(mine, 11 + (n % 6));
      const result = createSearch(engine, { collection: capped, slots: SERIES_SLOTS }).war(3);
      expect("decks" in result).toBe(possible(mine, SERIES_SLOTS, 3));
      if ("decks" in result) followsWarRules(result.decks, mine, 3, 3);
      else for (const s of result.short) expect(s.have).toBeLessThan(s.want);
      return "decks" in result;
    });
    expect(new Set(outcomes).size).toBe(2);
  });
});
