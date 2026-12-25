import { describe, expect, it } from "vitest";
import { chanceOf, MOST_KEPT, readPlayed, recordWith, remember, review, toPlayed, type Played } from "../src/lib/results.ts";
import { sampleBattles, type ApiBattle } from "../src/lib/sample.ts";
import { engine, id } from "./helpers.ts";

const normal = sampleBattles.filter((b) => toPlayed(b));
const kept = remember([], sampleBattles);
const [first] = kept as [Played];
const app = { engine, predictions: "model" as const };
const at = (n: number) => `202612${String(10 + Math.floor(n / 1440)).padStart(2, "0")}T${String(Math.floor(n / 60) % 24).padStart(2, "0")}${String(n % 60).padStart(2, "0")}00.000Z`;
const result = (won: boolean | null) => ({ mine: { ...first.mine, crowns: won === false ? 0 : 1 }, theirs: { ...first.theirs, crowns: won === true ? 0 : 1 } });
/** The same battle over and over, with these results. */
const series = (results: (boolean | null)[], from = 0): Played[] => results.map((won, i) => ({ ...first, ...result(won), time: at(from + i) }));
const wins = (won: number, games: number) => Array.from({ length: games }, (_, i) => i < won);

describe("the battles a device keeps", () => {
  it("adds new ones once, newest first, and drops the oldest at the limit", () => {
    expect(kept).toHaveLength(normal.length);
    expect(remember(kept, sampleBattles)).toEqual(kept);
    expect(remember(kept.slice(3), sampleBattles.slice(0, 5))).toEqual(remember([], [...sampleBattles.slice(0, 5), ...normal.slice(3)]));
    const times = kept.map((b) => b.time);
    expect(times).toEqual(times.toSorted().toReversed());
    const many = series(wins(5, MOST_KEPT + 20));
    const all = remember(many, []);
    expect(all).toHaveLength(MOST_KEPT);
    expect(all[0]!.time).toBe(many.at(-1)!.time);
  });

  it("leaves out other modes, 2v2 and duels, and never says who the opponent was", () => {
    const [battle] = normal as [ApiBattle];
    const twice = { ...battle.team[0]!, cards: [...battle.team[0]!.cards, ...battle.team[0]!.cards] };
    for (const other of [{ ...battle, type: "trail" }, { ...battle, team: [...battle.team, ...battle.team] }, { ...battle, team: [twice] }, { ...battle, opponent: [] }]) expect(toPlayed(other)).toBeNull();
    const secret = { ...battle, opponent: [{ ...battle.opponent[0]!, name: "Somebody Else" }] };
    expect(JSON.stringify(remember([], [secret]))).not.toContain("Somebody");
  });

  it("reads back what it wrote, without what is damaged", () => {
    expect(readPlayed(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    const cards = first.mine.cards;
    const damaged = [
      null, {}, { ...first, time: "yesterday" }, { ...first, mode: "chess" }, { ...first, league: null }, { ...first, theirs: null },
      { ...first, mine: { crowns: 1, cards: cards.slice(1) } }, { ...first, mine: { crowns: 1, cards: [...cards.slice(1), cards[1]] } }, { ...first, mine: { crowns: 1, cards: cards.map(([card, level]) => [card, level, 9]) } },
    ];
    expect(readPlayed([...damaged, first])).toEqual([first]);
    for (const x of [null, undefined, "x", {}]) expect(readPlayed(x)).toEqual([]);
  });
});

describe("the player's own results", () => {
  const chance = chanceOf(app, first) / 100;

  it("counts wins next to what was predicted, without draws", () => {
    const found = review(app, series([true, false, null, true]))!;
    expect(found).toMatchObject({ games: 3, wins: 2, drawn: 1, clear: 0 });
    expect(found.expected).toBeCloseTo(3 * chance, 9);
    expect(found.since.toISOString()).toBe("2026-12-10T00:00:00.000Z");
    expect(review(app, series([null]))).toBeNull();
    expect(review(app, [])).toBeNull();
  });

  it("says nothing about luck without a tested model", () => {
    const found = review({ engine, predictions: "estimate" }, series(wins(40, 40)))!;
    expect(found).toMatchObject({ games: 40, wins: 40, expected: null, clear: 0 });
    expect([...found.decks, ...found.against].every((t) => t.expected === null && t.clear === 0)).toBe(true);
  });

  it("calls a difference clear only when it is more than luck", () => {
    const luck = Math.sqrt(100 * chance * (1 - chance));
    const clear = (off: number) => review(app, series(wins(Math.round(100 * chance + off * luck), 100)))!.clear;
    expect([clear(-3), clear(-2), clear(2), clear(3)]).toEqual([-1, 0, 0, 1]);
  });

  it("compares a deck and a win condition with how the player does on average", () => {
    // Someone who wins 80% of everything is good, but not with one deck or against one card in particular.
    const good = review(app, series(wins(80, 100)))!;
    expect(good.clear).toBe(1);
    expect(good.decks).toHaveLength(1);
    expect(good.decks[0]).toMatchObject({ games: 100, wins: 80, clear: 0 });
    expect(good.decks[0]!.expected).toBeCloseTo(80, -0.5);
    expect(good.against.every((t) => t.clear === 0)).toBe(true);

    // The same battles, but all losses are with another deck.
    const cards = first.mine.cards.map((c, i): (typeof first.mine.cards)[number] => (i ? c : [id("P.E.K.K.A"), 14, 0]));
    const lost = series(wins(0, 40), 60).map((b) => ({ ...b, mine: { ...b.mine, cards } }));
    const two = review(app, [...series(wins(40, 40)), ...lost])!;
    expect(two.decks.map((d) => [d.wins, d.games, d.clear])).toEqual([[40, 40, 1], [0, 40, -1]]);
  });

  it("puts every win condition of the opponent in the list, most met first", () => {
    const found = review(app, kept)!;
    const cards = kept.filter((b) => b.mine.crowns !== b.theirs.crowns).flatMap((b) => b.theirs.cards.map(([card]) => card)).filter((card) => engine.catalog.get(card)!.roles.includes("win-condition"));
    expect(found.against.reduce((n, t) => n + t.games, 0)).toBe(cards.length);
    expect(new Set(found.against.map((t) => t.card))).toEqual(new Set(cards));
    const games = found.against.map((t) => t.games);
    expect(games).toEqual(games.toSorted((a, b) => b - a));
  });

  it("knows how often the player won with exactly one deck", () => {
    const cards = first.mine.cards.map(([card]) => card);
    expect(recordWith(series([true, true, false, null]), { cards: cards.toReversed(), forms: {} })).toEqual({ games: 3, wins: 2 });
    expect(recordWith(series([true]), { cards: [...cards.slice(1), id("P.E.K.K.A")], forms: {} })).toEqual({ games: 0, wins: 0 });
  });
});
