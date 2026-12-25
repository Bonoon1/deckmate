import { describe, expect, it } from "vitest";
import { createEngine, createSearch, decksByHeight, type CardId, type Collection, type Deck, type MetaDeck, type ModelFile } from "../src/engine/index.ts";
import { sampleEngineData, sampleStats } from "../src/lib/sample.ts";
import { collection, engine, ids } from "./helpers.ts";
import { free, HOG, known } from "./tools.ts";

const [golem, balloon, graveyard] = ids("Golem, Balloon, Graveyard") as [CardId, CardId, CardId];
/** Decks that differ from each other, each with this win condition and played by this many people. */
const REST = ids("Knight, Musketeer, Valkyrie, Archers, Bomber, Skeletons, Cannon, Tesla, Zap, Fireball, Arrows, Witch, Wizard, Ice Spirit, Baby Dragon, Mini P.E.K.K.A");
const played = (card: CardId, count: number, players: number, from = 0): Omit<MetaDeck, "name">[] =>
  Array.from({ length: count }, (_, i) => ({ cards: [card, ...Array.from({ length: 7 }, (_, j) => REST[(from + i + j) % REST.length]!)], forms: {}, games: 0, wins: 0, players }));
/** The same for decks that were counted instead of sampled. */
const popular = (...of: Parameters<typeof played>) => played(...of).map((d) => ({ ...d, games: 2 * d.players!, wins: d.players! }));
const withHeights = (...heights: Omit<MetaDeck, "name">[][]) => createEngine({ ...sampleEngineData, heights });
const hog = free(HOG);
const against = (made: typeof engine, card: CardId, deck: Deck = hog, mine?: Collection) => made.winConditions(deck, mine).find((w) => w.card === card);
/** The same figure the long way: one prediction per deck. */
const byHand = (decks: readonly Omit<MetaDeck, "name">[]) => {
  const people = decks.reduce((n, d) => n + d.players!, 0);
  return decks.reduce((n, d) => n + (d.players! / people) * engine.predict(hog, { cards: d.cards, forms: {} }), 0);
};

describe("the win rate against a win condition", () => {
  it("is the average over everyone who plays it", () => {
    const own = [...played(golem, 16, 4), ...popular(golem, 4, 9, 5), ...played(balloon, 30, 1, 3)];
    const found = withHeights(own).winConditions(hog);
    expect(found.map((w) => w.card).sort()).toEqual([balloon, golem].sort());
    expect(against(withHeights(own), golem)!.winRate).toBeCloseTo(byHand(own.slice(0, 20)), 9);
    expect(found.map((w) => w.winRate)).toEqual(found.map((w) => w.winRate).toSorted((a, b) => a - b));
  });
  it("takes decks from the next height only as long as there are too few", () => {
    const [near, far, last] = [played(golem, 12, 3), played(golem, 13, 1, 7), played(golem, 9, 50, 3)];
    expect(against(withHeights(near, far, last), golem)!.winRate).toBeCloseTo(byHand([...near, ...far]), 9);
    expect(against(withHeights(last, near), golem)!.winRate).toBeCloseTo(byHand([...last, ...near]), 9);
    // Only the sample can be off, so when half the people play a popular deck, half as many tell the same.
    const half = [...played(golem, 7, 3), ...popular(golem, 1, 21, 9)];
    expect(against(withHeights(half, last), golem)!.winRate).toBeCloseTo(byHand(half), 9);
    const less = [...played(golem, 7, 3), ...popular(golem, 1, 15, 9)];
    expect(against(withHeights(less, last), golem)!.winRate).toBeCloseTo(byHand([...less, ...last]), 9);
    // A card that nearly everyone plays in the same deck is not rare, however few decks there are.
    const one = popular(golem, 1, 100);
    expect(against(withHeights(one, last), golem)!.winRate).toBeCloseTo(byHand(one), 9);
    expect(against(withHeights(popular(golem, 1, 99)), golem)).toBeUndefined();
  });
  it("is left out when hardly anyone plays the card, and also works without heights", () => {
    expect(against(withHeights(played(golem, 25, 1), played(graveyard, 4, 1)), graveyard)).toBeUndefined();
    const holds = (card: CardId) => engine.field.filter((f) => f.deck.cards.includes(card)).length;
    for (const made of [engine, withHeights()])
      for (const { card, decks } of made.winConditions(hog)) expect(decks).toHaveLength(holds(card));
  });
  it("counts a deck with two win conditions for both", () => {
    const both = played(golem, 25, 1).map((d) => ({ ...d, cards: [balloon, ...d.cards.slice(0, 7)] }));
    const found = withHeights(both).winConditions(hog);
    expect(found).toHaveLength(2);
    expect(found[0]!.winRate).toBeCloseTo(found[1]!.winRate, 9);
  });
});

describe("one deck has one figure everywhere", () => {
  const trained: ModelFile = { ...sampleEngineData.model, trainedTo: "2026-12-20T00:00:00Z", levelWeight: 0.4 };
  const heights = decksByHeight(sampleStats, { mode: "ladder", league: null, rating: 7500 });
  const careful = createEngine({ ...sampleEngineData, model: trained, normalLevel: 14, heights });
  const mine: Collection = new Map([...collection].map(([card, c]) => [card, { ...c, level: 13 }]));
  // Someone's own idea, of which only a part of the lead counts, and a deck that everyone knows.
  const own = createSearch(careful, { collection }).recommend().decks.find((d) => d.experimental)!.deck;
  it("among the matchups, behind a win condition and in the comparison, with the player's levels", () => {
    for (const deck of [own, known[0]!]) {
      const matchups = careful.matchups(deck, mine);
      expect(careful.versus(deck, matchups.map((m) => m.deck), mine).map((p, i) => p - matchups[i]!.winRate).every((d) => Math.abs(d) < 1e-9)).toBe(true);
      const rows = careful.winConditions(deck, mine);
      expect(rows.length).toBeGreaterThan(3);
      for (const { card, decks } of rows)
        for (const d of decks) {
          expect(d.deck.cards).toContain(card);
          expect(matchups).toContainEqual(d);
        }
    }
  });
  it("and what the cards do better or worse does not depend on the levels", () => {
    const [low, equal] = [careful.winConditions(own, mine), careful.winConditions(own)];
    const average = careful.metrics(own).winRate;
    for (const { card, edge, winRate } of equal) {
      expect(edge).toBeCloseTo(winRate - average, 9);
      const same = low.find((w) => w.card === card)!;
      expect(same.edge).toBeCloseTo(edge, 9);
      expect(same.winRate).toBeLessThan(winRate);
    }
  });
  it("and adds up to the win rate of the deck", () => {
    expect(careful.metrics(own).exactGames).toBe(0);
    // Every deck of the field in a group of its own: together they are what the deck meets.
    const games = careful.field.reduce((n, f) => n + f.meta.games, 0);
    const mean = careful.versus(own, careful.field.map((f) => f.deck), mine).reduce((n, p, i) => n + (careful.field[i]!.meta.games / games) * p, 0);
    expect(mean).toBeCloseTo(careful.metrics(own, mine).winRate, 9);
    const plain = engine.versus(own, [known[0]!])[0]!;
    expect(engine.metrics(own).winRate).toBeGreaterThan(50);
    expect(careful.versus(own, [known[0]!])[0]!).toBeLessThan(plain);
    expect(plain).toBeCloseTo(engine.predict(own, known[0]!), 9);
  });
  it("keeps the popular decks behind a win condition in order of how often they are played", () => {
    const place = new Map(careful.field.map((f, i) => [f.deck, i]));
    for (const { decks } of careful.winConditions(own)) expect(decks.map((d) => place.get(d.deck)!)).toEqual(decks.map((d) => place.get(d.deck)!).toSorted((a, b) => a - b));
  });
});
