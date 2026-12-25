import { describe, expect, it } from "vitest";
import { DECK_SIZE, MAX_SHARED_CARDS, SLOT_RULES } from "../src/config/deck-rules.ts";
import { arrangeDeck, createEngine, createSearch, seededRandom, sharedCards, type BuiltDeck, type CardId, type Engine, type ModelFile } from "../src/engine/index.ts";
import { fitSpecials, openSlots, type SpecialCard } from "../src/engine/slots.ts";
import { sampleEngineData } from "../src/lib/sample.ts";
import { collection, engine, search } from "./helpers.ts";

// The search takes short cuts. None of them may ever change an answer.

const random = seededRandom(3);
const cards = [...collection.keys()].filter((id) => engine.catalog.get(id)?.roles.length);
const some = (n: number): CardId[] => {
  const picked = new Set<CardId>();
  while (picked.size < n) picked.add(cards[Math.floor(random() * cards.length)]!);
  return [...picked];
};

/** Four models that disagree, with levels and the doubt about decks of the app itself, like the ones that are trained. */
const four: ModelFile = (() => {
  const [first] = sampleEngineData.model.members;
  const shift = (weights: Record<string, number> = {}) => Object.fromEntries(Object.entries(weights).map(([key, w]) => [key, w + (random() - 0.5) / 5]));
  const members = [1, 2, 3, 4].map((n) => ({ ...first!, name: `sample ${n}`, share: 0.25, cards: shift(first!.cards), forms: shift(first!.forms ?? {}), unusual: -random() }));
  const ids = Object.keys(first!.cards);
  const special = Object.fromEntries(ids.flatMap((a) => ids.map((b) => [`${a}-${b}`, (random() - 0.5) / 4])));
  const decks = Object.fromEntries(sampleEngineData.metaDecks.map((d) => [d.cards.toSorted((a, b) => a - b).join(), -random() / 2]));
  return { ...sampleEngineData.model, members, special, modes: { ranked: { scale: 1, level: 0 }, ladder: { scale: 0.9, level: 0, decks } }, levelWeight: 0.4, trainedTo: "2026-12-20T00:00:00Z" };
})();
const engines: [string, Engine][] = [
  ["the sample model", engine],
  ["four models with levels", createEngine({ ...sampleEngineData, model: four, normalLevel: 13 })],
];

describe.each(engines)("short cuts with %s", (_, engine) => {
  const decks = [...engine.metaDecks.slice(0, 40).map((d) => d.deck), ...Array.from({ length: 200 }, () => engine.arrange(some(8), collection)).filter((d) => d !== null)];

  it("never thinks less of a deck than its real figures", () => {
    for (const deck of decks)
      for (const owned of [undefined, collection]) {
        const real = engine.metrics(deck, owned);
        const { score, confidence, ...rest } = engine.atBest(deck, owned);
        expect(score).toBeGreaterThanOrEqual(real.score);
        expect(confidence).toBeGreaterThanOrEqual(real.confidence);
        // At most what all models agreeing is worth: a quarter of the confidence, and that of the 12 points for it.
        expect(score - real.score).toBeLessThan(3.001);
        for (const [key, value] of Object.entries(rest)) {
          if (typeof value === "number") expect(value, key).toBeCloseTo(real[key as "winRate"] as number, 6);
          else expect(value, key).toBe(real[key as "levelsIncluded"]);
        }
      }
  });

  it("finds every known deck that looks like this one", () => {
    // With two other cards a deck is only just similar, whichever two those are.
    const close = engine.metaDecks.map(({ meta }) => ({ cards: [...meta.cards.slice(2), ...some(8).filter((id) => !meta.cards.includes(id)).slice(0, 2)] }));
    for (const { cards } of [...decks, ...close, { cards: some(7) }, { cards: some(5) }]) {
      const shared = engine.metaDecks.map(({ meta }) => ({ meta, n: meta.cards.filter((id) => cards.includes(id)).length }));
      const games = (from: number, to: number) => shared.filter(({ n }) => n >= from && n <= to).reduce((sum, { meta }) => sum + meta.games, 0);
      expect(engine.metrics({ cards, forms: {} })).toMatchObject({ exactGames: games(8, 8), similarGames: games(6, 7) });
    }
  });

  it("gives the same decks as a search that works out every deck", { timeout: 60_000 }, () => {
    const slow = { ...engine, atBest: (...args: Parameters<Engine["metrics"]>) => ({ ...engine.metrics(...args), score: Infinity }) };
    const [quick, full] = [engine, slow].map((e) => createSearch(e, { collection, priorities: { confidence: "high", elixir: "low" } }));
    expect(quick!.recommend()).toEqual(full!.recommend());
    expect(quick!.war()).toEqual(full!.war());
  });
});

describe("choosing forms", () => {
  it("fills the slots as well as trying everything does", () => {
    for (let n = 0; n < 150; n++) {
      const deck = some(8);
      const slots = openSlots([undefined, 4, 7][n % 3]);
      const worth = new Map(deck.flatMap((id) => ["evolution", "hero"].map((form) => [`${id}:${form}`, random() * 2 - 1])));
      const value = (id: CardId, form: string) => worth.get(`${id}:${form}`)!;
      const champions = deck.filter((id) => engine.catalog.get(id)?.rarity === "champion");
      // Every way to give each card one of its forms or none.
      let most = -Infinity;
      const all = (i: number, specials: SpecialCard[], sum: number) => {
        const id = deck[i];
        if (id === undefined) return void (fitSpecials(specials, slots) && (most = Math.max(most, sum)));
        all(i + 1, champions.includes(id) ? [...specials, { id, kind: "champion" }] : specials, sum);
        for (const form of collection.get(id)?.forms ?? []) all(i + 1, [...specials, { id, kind: form }], sum + 100 + value(id, form));
      };
      all(0, [], 0);
      const found = arrangeDeck(deck, engine.catalog, slots, { collection, formValue: value });
      if (most === -Infinity) expect(found).toBeNull();
      else expect(Object.entries(found!.forms).reduce((sum, [id, form]) => sum + 100 + value(Number(id), form), 0)).toBeCloseTo(most, 6);
    }
    expect(SLOT_RULES).toHaveLength(3);
  });
});

describe("known decks first", () => {
  it("are the ones the full answer begins with", () => {
    const known = search.known();
    expect(known.length).toBeGreaterThan(0);
    expect(known.every((d) => !d.experimental)).toBe(true);
    expect(search.recommend().decks.slice(0, known.length)).toEqual(known);
  });
});

describe("more decks to choose from", () => {
  const key = ({ deck }: BuiltDeck) => deck.cards.toSorted((a, b) => a - b).join();
  const first = search.recommend().decks;

  it("go on from the first ones with every other known deck", () => {
    const known = search.known();
    const all = search.allKnown();
    expect(all.slice(0, known.length)).toEqual(known);
    expect(all.length).toBeGreaterThan(known.length);
    expect(new Set(all.map(key)).size).toBe(all.length);
    for (const [i, d] of all.entries()) {
      expect(d.experimental).toBe(false);
      expect(d.metrics.evenWinRate).toBeGreaterThanOrEqual(47);
      // One other card does not make another deck.
      for (const other of all.slice(0, i)) expect(sharedCards(d.deck.cards, other.deck.cards)).toBeLessThan(DECK_SIZE - 1);
    }
  });

  it("are new every time the player asks again", () => {
    const shown = [...first];
    for (let round = 0; round < 3; round++) {
      const more = search.moreNew(shown.map((d) => d.deck.cards));
      expect(more.length).toBeGreaterThan(0);
      for (const d of more) {
        expect(d.experimental).toBe(true);
        expect(engine.check(d.deck, { collection })).toEqual([]);
        expect(d.metrics.evenWinRate).toBeGreaterThanOrEqual(47);
        for (const other of shown) expect(sharedCards(d.deck.cards, other.deck.cards)).toBeLessThanOrEqual(MAX_SHARED_CARDS);
        shown.push(d);
      }
    }
    const again = first.map((d) => d.deck.cards);
    expect(search.moreNew(again)).toEqual(search.moreNew(again));
  });

  it("leave out the cards the player excluded", () => {
    const never = first[0]!.deck.cards[0]!;
    const picky = createSearch(engine, { collection, excluded: [never] });
    for (const d of [...picky.allKnown(), ...picky.moreNew([])]) expect(d.deck.cards).not.toContain(never);
  });
});
