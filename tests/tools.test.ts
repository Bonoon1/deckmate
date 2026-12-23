import { describe, expect, it } from "vitest";
import { createEngine, createSearch, deckLink, DECK_SIZE, openSlots, readDeckLink, sharedCards } from "../src/engine/index.ts";
import { isLarge, randomCollections, slotsAreValid } from "./collections.ts";
import { sampleEngineData } from "../src/lib/sample.ts";
import { collection, engine, ids, search } from "./helpers.ts";
import { follows, free, HOG, known } from "./tools.ts";

const DRAGON = ids("Golem, Baby Dragon, Night Witch, Lumberjack, Tornado, Lightning, Barbarian Barrel, Mega Minion");

describe("deck link", () => {
  it("reads back every link the app makes, and links inside a shared text", () => {
    for (const deck of known) expect(readDeckLink(deckLink(deck.cards))).toEqual([...deck.cards]);
    const list = HOG.join(";");
    expect(readDeckLink(`Try this! https://link.clashroyale.com/en/?clashroyale://copyDeck?deck=${list}&l=Royals&tt=159000000 bye`)).toEqual(HOG);
    expect(readDeckLink(`https://link.clashroyale.com/deck/en?deck=${HOG.join("%3B")}`)).toEqual(HOG);
    expect(readDeckLink(`https://link.clashroyale.com/deck/en?deck=${HOG.slice(0, 3).join(";")}`)).toEqual(HOG.slice(0, 3));
  });
  it("refuses anything else", () => {
    for (const bad of ["", "hello", "https://example.com/?deck=", `?deck=${[...HOG, 1].join(";")}`, `?deck=${HOG[0]};${HOG[0]}`, "?deck=0;1", "?deck=99999999999999999999"])
      expect(readDeckLink(bad), bad).toBeNull();
  });
});

describe("finishing a deck", () => {
  it.each([1, 2, 3, 4, 5, 6, 7])("from %i cards", (n) => {
    for (const cards of [HOG.slice(0, n), HOG.slice(-n)]) {
      const result = search.finish(cards);
      if ("failure" in result) throw new Error(result.failure);
      expect(result.decks).toHaveLength(3);
      result.decks.forEach((d, i) => {
        follows(d.deck);
        for (const c of cards) expect(d.deck.cards).toContain(c);
        // Three real choices, not one deck with a small change.
        for (const other of result.decks.slice(i + 1)) expect(sharedCards(d.deck.cards, other.deck.cards)).toBeLessThanOrEqual(DECK_SIZE - Math.min(3, DECK_SIZE - n));
        // The same deck has the same figures wherever it shows up.
        expect(d.metrics).toEqual(engine.metrics(d.deck, collection));
      });
    }
  });
  it("finds the best possible last card", () => {
    const seven = HOG.slice(0, 7);
    const result = search.finish(seven);
    if ("failure" in result) throw new Error(result.failure);
    const all = search.pool().flatMap((c) => (seven.includes(c) ? [] : (search.build([...seven, c]) ?? [])));
    const best = all.filter((b) => !engine.check(b.deck).length).reduce((a, b) => (b.metrics.score > a.metrics.score ? b : a));
    expect(result.decks[0]!.metrics.score).toBeCloseTo(best.metrics.score, 9);
  });
  it("says why it cannot", () => {
    const missing = [...engine.catalog.keys()].find((c) => !collection.has(c))!;
    expect(search.finish([missing])).toMatchObject({ failure: "not-owned", cards: [missing] });
    // Seven cards that leave no room for both a win condition and a spell.
    expect(search.finish(ids("Knight, Archers, Musketeer, Valkyrie, Skeletons, Cannon, Tesla"))).toMatchObject({ failure: "no-valid-deck" });
    const strange = createEngine({ ...sampleEngineData, cards: [...sampleEngineData.cards, { id: 26999999, name: "New", rarity: "common", maxLevel: 16, elixirCost: 1 }] });
    const mine = new Map([...collection, [26999999, { id: 26999999, level: 16, forms: [] }]]);
    expect(createSearch(strange, { collection: mine }).finish([26999999])).toMatchObject({ failure: "no-role" });
  });
});

describe("swaps", () => {
  it("shows for every swap exactly the score of the new deck", () => {
    const base = search.build(HOG)!;
    const swaps = search.swaps(base.deck);
    expect(swaps).toHaveLength(DECK_SIZE);
    for (const s of swaps) {
      expect([...s.built.deck.cards].sort()).toEqual(base.deck.cards.map((c) => (c === s.out ? s.in : c)).sort());
      expect(s.scoreChange).toBeCloseTo(engine.metrics(s.built.deck, collection).score - base.metrics.score, 9);
      expect(engine.check(s.built.deck)).toEqual([]);
      expect(search.bestReplacement(base, s.out)).toEqual({ card: s.in, scoreChange: s.scoreChange });
    }
    expect(swaps.map((s) => s.scoreChange)).toEqual(swaps.map((s) => s.scoreChange).toSorted((a, b) => b - a));
  });
  it("repairs a deck that breaks a rule, and leaves cards alone that are not owned", () => {
    const noSpell = ids("Hog Rider, Musketeer, Ice Golem, Ice Spirit, Skeletons, Cannon, Archers, Valkyrie");
    const fixes = search.swaps(free(noSpell));
    expect(fixes.length).toBeGreaterThan(0);
    for (const s of fixes) expect(engine.check(s.built.deck)).toEqual([]);
    const missing = [...engine.catalog.values()].find((c) => !collection.has(c.id) && c.type === "troop" && c.rarity !== "champion")!.id;
    const borrowed = search.swaps(free([...HOG.slice(0, 1), missing, ...HOG.slice(2)]));
    for (const s of borrowed) if (s.out !== missing) expect(s.built.deck.cards).toContain(missing);
  });
});

describe("matchups", () => {
  it("is a mirror image when the decks change places", () => {
    const decks = [...known, free(HOG), free(DRAGON)];
    for (const a of decks) for (const b of decks) expect(engine.predict(a, b) + engine.predict(b, a)).toBeCloseTo(100, 9);
    expect(engine.predict(decks[0]!, decks[0]!)).toBeCloseTo(50, 9);
  });
  it("gives the same chance in the calculator, the matchup list and the counter tool", () => {
    const deck = free(HOG);
    for (const m of engine.matchups(deck)) expect(m.winRate).toBeCloseTo(engine.predict(deck, m.deck), 9);
    const rivals = known.slice(0, 3);
    const { each, mean } = engine.against(rivals)(deck);
    each.forEach((p, i) => expect(p).toBeCloseTo(engine.predict(deck, rivals[i]!), 9));
    expect(mean).toBeCloseTo(each.reduce((a, b) => a + b, 0) / 3, 9);
  });
});

describe("counter decks", () => {
  it.each([1, 2, 5])("against %i decks at once", (n) => {
    const rivals = known.slice(2, 2 + n);
    const counters = search.counter(rivals);
    expect(counters.length).toBeGreaterThan(0);
    counters.forEach((c, i) => {
      follows(c.deck);
      expect(c.each).toHaveLength(n);
      expect(c.each[0]).toBeCloseTo(engine.predict(c.deck, rivals[0]!), 9);
      expect(c.metrics).toEqual(engine.metrics(c.deck, collection));
      for (const other of counters.slice(i + 1)) expect(sharedCards(c.deck.cards, other.deck.cards)).toBeLessThanOrEqual(5);
    });
    // Made for these rivals, so better against them than the decks for everything.
    const general = search.recommend().decks.map((d) => engine.against(rivals)(d.deck).mean);
    expect(counters[0]!.mean).toBeGreaterThan(general.reduce((a, b) => a + b, 0) / general.length);
  });
  it("has nothing to say without a rival", () => expect(search.counter([])).toEqual([]));
});

it("keeps to the rules for all kinds of players and arenas", { timeout: 60_000 }, () => {
  for (const c of randomCollections().filter(isLarge).slice(0, 12).concat(randomCollections().filter((_, n) => n % 5 === 1).slice(0, 4))) {
    const { mine, slots } = c;
    const s = createSearch(engine, { collection: mine, slots });
    const some = [...mine.keys()].filter((x) => engine.catalog.get(x)!.rarity !== "champion").slice(0, 3);
    const finished = s.finish(some);
    for (const d of [...("failure" in finished ? [] : finished.decks), ...s.counter(known.slice(0, 1))]) {
      expect(engine.check(d.deck, { collection: mine, slots })).toEqual([]);
      expect(slotsAreValid(d.deck, slots.length)).toBe(true);
    }
  }
  expect(openSlots(1)).toEqual([]);
});
