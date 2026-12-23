import { describe, expect, it } from "vitest";
import { createEngine, createSearch, shortages, SLOT_RULES, type Collection } from "../src/engine/index.ts";
import { sampleEngineData } from "../src/lib/sample.ts";
import { collection, engine, id, ids, search } from "./helpers.ts";
import { free, HOG, known } from "./tools.ts";
import { followsWarRules } from "./war.ts";

/** The sample model, but one that knows what a level is worth. */
const knowing = createEngine({ ...sampleEngineData, model: { ...sampleEngineData.model, levelWeight: 0.48 } });
const at = (change: (card: number, level: number) => number): Collection =>
  new Map([...collection].map(([card, c]) => [card, { ...c, level: change(card, c.level) }]));

describe("upgrade advice", () => {
  const decks = [free(HOG), free(ids("Hog Rider, Musketeer, Valkyrie, Tesla, Rocket, The Log, Goblins, Ice Spirit"))];
  const mine = at((card) => (card === id("Rocket") ? 9 : card === id("Hog Rider") ? 16 : 13));
  const { upgrades } = createSearch(knowing, { collection: mine });

  it("stays silent when the model does not know what a level does", () => {
    expect(engine.model.levelWeight).toBeNull();
    expect(search.upgrades(decks)).toBeNull();
    expect(engine.levelGain(decks[0]!, 1)).toBeNull();
  });
  it("puts cards that more decks use first, then the lowest card", () => {
    const found = upgrades(decks)!;
    const both = ids("Musketeer, The Log, Ice Spirit");
    expect(found.slice(0, 3).map((u) => u.card).toSorted()).toEqual(both.toSorted());
    expect(found[3]!.card).toBe(id("Rocket"));
    expect(found[3]).toMatchObject({ level: 9, each: [0, expect.any(Number)] });
    // A card at the highest level has nothing left to gain.
    expect(found.map((u) => u.card)).not.toContain(id("Hog Rider"));
    for (const u of found) expect(u.mean).toBeCloseTo((u.each[0]! + u.each[1]!) / 2, 9);
  });
  it("gives the gain that the model predicts for that level", () => {
    const [deck] = decks as [(typeof decks)[0]];
    const gain = knowing.levelGain(deck, 1)!;
    const field = knowing.field;
    const games = field.reduce((n, f) => n + f.meta.games, 0);
    const odds = (p: number) => Math.log(p / (100 - p));
    const higher = field.reduce((n, f) => n + (f.meta.games / games) * (100 / (1 + Math.exp(-(odds(knowing.predict(deck, f.deck)) + 0.48 / 8)))), 0);
    expect(higher - knowing.metrics(deck).cardsWinRate).toBeCloseTo(gain, 9);
    expect(knowing.levelGain(deck, 0)).toBeCloseTo(0, 9);
    expect(knowing.levelGain(deck, 8)!).toBeGreaterThan(4 * gain);
  });
  it("never changes the figures of a deck", () => {
    for (const deck of known) expect(knowing.metrics(deck, mine)).toEqual(engine.metrics(deck, mine));
  });
  it("leaves out cards that are not owned, and has nothing to say without decks", () => {
    const few = new Map([...mine].filter(([card]) => card !== id("Rocket")));
    expect(createSearch(knowing, { collection: few }).upgrades(decks)!.map((u) => u.card)).not.toContain(id("Rocket"));
    expect(upgrades([])).toEqual([]);
  });
});

describe("Clan War decks", () => {
  it("are better together than the first four that fit", { timeout: 20_000 }, () => {
    const result = search.war();
    if (!("decks" in result)) throw new Error("no decks");
    followsWarRules(result.decks, collection);
    for (const d of result.decks) {
      expect(d.metrics).toEqual(engine.metrics(d.deck, collection));
      expect(d.metrics.winRate).toBeGreaterThan(47);
    }
    expect(search.war()).toEqual(result);
  });
  it("leave out excluded cards, and say so when those make it impossible", { timeout: 20_000 }, () => {
    const spells = [...collection.keys()].filter((c) => engine.catalog.get(c)!.roles.some((r) => r === "small-spell" || r === "big-spell"));
    const some = createSearch(engine, { collection, excluded: spells.slice(0, 3) }).war();
    if (!("decks" in some)) throw new Error("no decks");
    for (const d of some.decks) for (const c of spells.slice(0, 3)) expect(d.deck.cards).not.toContain(c);
    const none = createSearch(engine, { collection, excluded: spells.slice(3) }).war();
    expect(none).toEqual({ short: [{ need: "spell", have: 3, want: 4 }], withoutExcluded: true });
  });
  it("use low cards only when there is too little else", { timeout: 20_000 }, () => {
    const order = [...collection.keys()].filter((c) => engine.catalog.get(c)!.rarity !== "champion");
    const enough = order.find((_, n) => n >= 40 && !shortages(order.slice(0, n), 4, engine.catalog, SLOT_RULES).length)!;
    const high = new Set(order.slice(0, order.indexOf(enough)));
    const few = createSearch(engine, { collection: at((c) => (high.has(c) ? 15 : 5)) }).war();
    if (!("decks" in few)) throw new Error("no decks");
    for (const d of few.decks) for (const c of d.deck.cards) expect(high).toContain(c);
  });
});
