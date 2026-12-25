import { describe, expect, it } from "vitest";
import {
  cardReport, createEngine, groupOf, opponentsFor, pairKey, partnersOf, popularDecks, predict, withNames,
  type CardId, type DeckStat, type GameMode, type ModelFile, type ModeStats, type StatsFile,
} from "../src/engine/index.ts";
import { appFor, inMode, warApp } from "../src/lib/app.ts";
import { sampleBattles, sampleEngineData, samplePlayer, sampleStats } from "../src/lib/sample.ts";
import { DEFAULT_SETTINGS } from "../src/lib/settings.ts";
import { engine as sampleEngine, id, ids } from "./helpers.ts";

const played = (cards: readonly CardId[], games: number, wins = games / 2): DeckStat => ({ cards: [...cards], forms: {}, games, wins });

describe("best partners", () => {
  // 1 and 2 belong together, 9 is in every deck, and 30 was next to 1 only once.
  const rest = (first: number) => Array.from({ length: 5 }, (_, i) => first + i);
  const decks = [played([1, 2, 9, ...rest(10)], 100), played([1, 2, 9, ...rest(20)], 80), played([1, 30, 9, ...rest(40)], 5), ...[50, 60, 70, 80].map((n) => played([9, n + 8, n + 7, ...rest(n)], 200))];
  it("are the cards that are often in the same deck, and more often than chance", () => {
    const found = partnersOf(1, decks);
    expect(found[0]).toMatchObject({ card: 2, together: 180 / 185 });
    // 185 of 985 games hold card 1, and card 2 was in no other deck.
    expect(found[0]!.lift).toBeCloseTo(985 / 185, 10);
    expect(found.map((p) => p.card)).not.toContain(9);
    expect(found.map((p) => p.card)).not.toContain(30);
    expect(found.length).toBeLessThanOrEqual(6);
  });
  it("say nothing about a card that was hardly played", () => {
    expect(partnersOf(30, decks)).toEqual([]);
    expect(partnersOf(999, decks)).toEqual([]);
  });
});

it("counts every popular deck of a mode once, with all its games", () => {
  const [a, b, c] = [ids("Hog Rider, Musketeer, Cannon, Ice Spirit, Skeletons, Ice Golem, The Log, Fireball"), [1, 2, 3, 4, 5, 6, 7, 8], [11, 12, 13, 14, 15, 16, 17, 18]];
  const height = (from: number, ...decks: DeckStat[]) => ({ league: null, from, to: null, games: 1000, decks });
  const stats: ModeStats = { battles: 9, from: null, to: null, periods: [], decks: [played(a!, 90), played(b, 40)], heights: [height(0, played(a!, 30), played(b.toReversed(), 25)), height(5, played(b, 25), played(c, 7))] };
  expect(popularDecks(stats).map((d) => [d.cards.toSorted((x, y) => x - y)[0], d.games])).toEqual([[Math.min(...a!), 90], [1, 50], [11, 7]]);
  expect(popularDecks({ ...stats, heights: undefined })).toHaveLength(2);
});

const [hog, cannon, golem, arrows, giant, zap] = ids("Hog Rider, Cannon, Golem, Arrows, Giant, Zap") as [number, number, number, number, number, number];
const low = (a: number, b: number, w: number) => ({ [pairKey(a, b)]: a < b ? w : -w });
/** Four models that agree about some things and not about others. */
const model = (extra: Partial<ModelFile> = {}): ModelFile => ({
  ...sampleEngineData.model,
  sample: false,
  members: [-1.5, -0.5, 0.5, 1.5].map((n, i) => ({
    name: `sample ${i}`,
    share: 0.25,
    cards: { [hog]: 0.3, [cannon]: 0.2 },
    matchups: {
      ...low(hog, cannon, -0.12 + n * 0.01),
      ...low(hog, golem, 0.1 + n * 0.01),
      // Far too uncertain, too small, and hardly ever seen.
      ...low(hog, arrows, -0.1 + n * 0.2),
      ...low(hog, zap, -0.01),
      ...low(hog, giant, -0.3),
    },
    pairs: { [pairKey(hog, cannon)]: 0.04 + n * 0.001, [pairKey(hog, golem)]: -0.04, [pairKey(hog, arrows)]: 0.04 + n * 0.1, [pairKey(hog, giant)]: 0.2 },
  })),
  support: {
    cards: Object.fromEntries([...sampleEngine.catalog.keys()].map((c) => [c, c === giant ? 2 : 4000])),
    pairs: Object.fromEntries([cannon, golem, arrows].map((c) => [pairKey(hog, c), 500])),
  },
  ...extra,
});
const stats: StatsFile = { ...sampleStats, sample: false };
function report(card: CardId, file: ModelFile, mode: GameMode = "ladder") {
  const league = mode === "ranked" ? 4 : null;
  const opponents = opponentsFor(stats, { mode, league, rating: 8500 })!;
  const engine = createEngine({ ...sampleEngineData, model: file, group: groupOf(mode, league), field: withNames(opponents.decks, sampleEngine.catalog) });
  return { ...cardReport(card, { engine, stats, opponents, mode }), engine, opponents };
}

describe("one card against another", () => {
  it("lists only what the model is sure about", () => {
    const r = report(hog, model());
    expect(r.counters.map((e) => e.card)).toEqual([cannon]);
    expect(r.goodAgainst.map((e) => e.card)).toEqual([golem]);
    expect(r.extras!.map((e) => e.card)).toEqual([cannon]);
    expect(r.learned).toBe(4000);
  });
  it("is the same seen from the other card, with the sign turned around", () => {
    expect(report(cannon, model()).goodAgainst).toMatchObject([{ card: hog, points: -report(hog, model()).counters[0]!.points }]);
  });
  it("is exactly what the prediction changes by", () => {
    const file = model();
    const { engine, counters } = report(hog, file);
    const one = { cards: [hog], forms: {} };
    const other = { cards: [cannon], forms: {} };
    const without = { ...engine.model, members: engine.model.members.map((m) => ({ ...m, matchups: {} })) };
    const logit = (p: number) => Math.log(p / (1 - p));
    const change = logit(predict(engine.model, one, other)) - logit(predict(without, one, other));
    expect(100 / (1 + Math.exp(-change)) - 50).toBeCloseTo(counters[0]!.points, 10);
  });
  it("counts in Ranked as much as the model does there, and gives no figure for pairs", () => {
    const file = model({ modes: { ranked: { scale: 0.5, level: 0 }, ladder: { scale: 1, level: 0 } } });
    const [ranked, ladder] = [report(hog, file, "ranked"), report(hog, file)];
    expect(ranked.counters[0]!.points / ladder.counters[0]!.points).toBeCloseTo(0.5, 2);
    expect(ranked.extras).toBeNull();
    expect(ladder.extras).toHaveLength(1);
    // Older models have no modes, and are used as they are.
    expect(report(hog, model(), "ranked").counters).toEqual(report(hog, model()).counters.map((e) => ({ ...e, met: expect.any(Number) })));
  });
  it("stays silent when there is only one model, or none that knows about it", () => {
    const [first] = model().members;
    expect(report(hog, model({ members: [{ ...first!, share: 1 }] }))).toMatchObject({ counters: [], goodAgainst: [], extras: [], hardDecks: [], learned: 4000 });
    expect(report(hog, model({ members: [{ name: "card average", share: 1, cards: {} }] }))).toMatchObject({ learned: null, counters: [], easyDecks: [] });
    // Hardly ever played, so nothing about it is certain, however big the weight.
    expect(report(giant, model())).toMatchObject({ learned: 2, counters: [], goodAgainst: [], hardDecks: [], easyDecks: [] });
  });
  it("adds up over the decks around the player", () => {
    const r = report(hog, model());
    const points = (cards: readonly CardId[]) => {
      const w = -0.12 * Number(cards.includes(cannon)) + 0.1 * Number(cards.includes(golem)) - 0.3 * Number(cards.includes(giant));
      return 100 / (1 + Math.exp(-w)) - 50;
    };
    expect(r.hardDecks.length).toBeGreaterThan(0);
    const sure = [...r.hardDecks, ...r.easyDecks].filter((d) => !d.deck.cards.includes(arrows) && !d.deck.cards.includes(zap));
    expect(sure.length).toBeGreaterThan(0);
    for (const d of sure) expect(d.points).toBeCloseTo(points(d.deck.cards), 10);
    for (const list of [r.hardDecks, r.easyDecks]) expect(new Set(list.map((d) => d.name)).size).toBe(list.length);
    for (const d of r.hardDecks) expect(r.engine.field.some((f) => f.deck === d.deck)).toBe(true);
  });
});

describe("what was counted", () => {
  it("comes from the last week of the mode, and says how far it can be off", () => {
    const week = stats.modes.ladder.periods.find((p) => p.days === 7)!;
    const [, games, wins] = week.cards.find(([c]) => c === hog)!;
    const { use } = report(hog, model());
    expect(use).toMatchObject({ days: 7, battles: week.battles, games, share: games / (2 * week.battles) });
    expect(use!.won!.rate).toBeCloseTo((100 * wins) / games, 10);
    expect(use!.won!.margin).toBeCloseTo(1.96 * 50 / Math.sqrt(games), 10);
  });
  it("gives no win rate for a card that was hardly played or never", () => {
    const opponents = opponentsFor(stats, { mode: "ladder", league: null, rating: 8500 });
    const few: StatsFile = { ...stats, modes: { ...stats.modes, ladder: { ...stats.modes.ladder, periods: [{ days: 1, battles: 1000, cards: [[hog, 49, 30]] }] } } };
    const of = (card: CardId, s: StatsFile | null) => cardReport(card, { engine: sampleEngine, stats: s, opponents, mode: "ladder" }).use;
    expect(of(hog, few)).toMatchObject({ days: 1, games: 49, won: null });
    expect(of(golem, few)).toMatchObject({ games: 0, share: 0, won: null });
    expect(of(hog, null)).toBeNull();
  });
  it("shows decks around the player first, each deck once", () => {
    for (const card of [hog, golem, id("The Log")]) {
      const { decks, opponents, around } = report(card, model());
      expect(decks.length).toBeGreaterThan(0);
      for (const d of decks) expect(d.deck.cards).toContain(card);
      expect(new Set(decks.map((d) => d.deck.cards.toSorted().join())).size).toBe(decks.length);
      expect(decks.map((d) => d.around)).toEqual(decks.map((d) => d.around).toSorted((a, b) => Number(b) - Number(a)));
      const all = opponents.decks.reduce((n, d) => n + d.games, 0);
      expect(around).toEqual({ all: false, games: all, share: opponents.decks.filter((d) => d.cards.includes(card)).reduce((n, d) => n + d.games, 0) / all });
    }
  });
});

it("looks at the other mode without changing the player's choice", () => {
  const app = appFor({ fetchedAt: "2026-12-21T21:00:00Z", player: samplePlayer, battles: sampleBattles, cards: [...sampleEngineData.cards], stats, model: null, training: null }, { ...DEFAULT_SETTINGS, mode: "ranked" });
  expect(inMode(app, "ranked")).toBe(app);
  const other = inMode(app, "ladder");
  expect([app.mode, other.mode, other.place.mode]).toEqual(["ranked", "ladder", "ladder"]);
  expect(inMode(app, "ladder")).toBe(other);
  expect(warApp(app)).toBe(other);
});
