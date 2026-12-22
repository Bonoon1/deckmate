import { describe, expect, it } from "vitest";
import {
  ROLES,
  SLOT_RULES,
  arrangeDeck,
  buildCatalog,
  createEngine,
  createSearch,
  deckLink,
  fitSpecials,
  formsFromFlag,
  gameLevel,
  openSlots,
  seededRandom,
  sharedCards,
  specialsOf,
  type Collection,
  type Deck,
  type OwnedCard,
} from "../src/engine/index.ts";
import { sampleEngineData } from "../src/lib/sample.ts";
import { collection, engine, id, ids, search } from "./helpers.ts";

const { catalog } = engine;
const HOG = "Hog Rider, Musketeer, Ice Golem, Ice Spirit, Skeletons, Cannon, Fireball, The Log";
const plain = (cards: number[]): Deck => ({ cards, forms: {} });
const codes = (deck: Deck, options = {}) => engine.check(deck, options).map((i) => i.code);

/** Independent, position-based slot check, written separately from the engine. */
function slotsAreValid(deck: Deck, open = 3): boolean {
  const queenMerges = deck.forms[id("Archer Queen")] === "evolution";
  let specials = 0;
  return deck.cards.every((card, i) => {
    const form = deck.forms[card];
    const champion = catalog.get(card)!.rarity === "champion";
    if (!form && !champion) return true;
    specials++;
    if (i >= open) return false;
    if (queenMerges) return card === id("Archer Queen") ? i === 2 : i < 2 && specials <= 2;
    if (i === 0) return form === "evolution";
    if (i === 1) return form === "hero" || (champion && !form);
    return true;
  });
}

describe("levels", () => {
  it.each([
    [16, 16, 16],
    [14, 14, 16],
    [9, 11, 14],
    [1, 8, 9],
    [6, 6, 16],
  ])("level %i of %i is game level %i", (level, max, expected) => {
    expect(gameLevel(level, max)).toBe(expected);
  });

  it("reads evolution levels as flags", () => {
    expect(formsFromFlag(undefined)).toEqual([]);
    expect(formsFromFlag(1)).toEqual(["evolution"]);
    expect(formsFromFlag(2)).toEqual(["hero"]);
    expect(formsFromFlag(3)).toEqual(["evolution", "hero"]);
  });
});

describe("card roles", () => {
  it("gives every card a known role and the official name", () => {
    for (const card of catalog.values()) {
      expect(card.roles.length, card.name).toBeGreaterThan(0);
      for (const role of card.roles) expect(ROLES).toContain(role);
      expect(sampleEngineData.roles[card.id]!.name).toBe(card.name);
    }
  });

  it("never uses a card without a role in its own decks", () => {
    const data = {
      ...sampleEngineData,
      cards: [...sampleEngineData.cards, { id: 26999999, name: "Brand New", rarity: "common", maxLevel: 16, elixirCost: 1 }],
      model: {
        ...sampleEngineData.model,
        members: sampleEngineData.model.members.map((m) => ({ ...m, cards: { ...m.cards, 26999999: 5 } })),
      },
    };
    const owned = new Map(collection).set(26999999, { id: 26999999, level: 16, forms: [] });
    const { decks } = createSearch(createEngine(data), { collection: owned }).recommend();
    expect(decks.length).toBeGreaterThan(0);
    for (const d of decks) expect(d.deck.cards).not.toContain(26999999);
  });
});

describe("slots", () => {
  it("opens at arena 3, 5 and 10, and all at once in Ranked", () => {
    expect([2, 3, 5, 9, 10].map((a) => openSlots(a).length)).toEqual([0, 1, 2, 2, 3]);
    expect(openSlots()).toHaveLength(3);
  });

  it("puts each kind in a slot that accepts it", () => {
    const fit = (...kinds: ("evolution" | "hero" | "champion")[]) =>
      fitSpecials(kinds.map((kind, i) => ({ id: i + 1, kind })), SLOT_RULES);
    expect(fit("evolution", "evolution", "hero")).toEqual(new Map([[0, 1], [2, 2], [1, 3]]));
    expect(fit("champion", "champion")).toEqual(new Map([[1, 1], [2, 2]]));
    expect(fit("evolution", "evolution", "evolution")).toBeNull();
    expect(fit("champion", "hero", "champion")).toBeNull();
  });

  it("lets Archer Queen Evolution leave room for one other special card", () => {
    const queen = { id: id("Archer Queen"), kind: "evolution" as const };
    const hero = { id: 1, kind: "hero" as const };
    const evo = { id: 2, kind: "evolution" as const };
    expect(fitSpecials([queen, hero], SLOT_RULES)?.get(2)).toBe(queen.id);
    expect(fitSpecials([queen, evo], SLOT_RULES)).not.toBeNull();
    expect(fitSpecials([queen, hero, evo], SLOT_RULES)).toBeNull();
    expect(fitSpecials([queen], openSlots(5))).toBeNull();
  });

  it("orders cards for the slots and keeps all eight", () => {
    const cards = ids(HOG);
    const deck = arrangeDeck(cards, catalog, SLOT_RULES)!;
    expect([...deck.cards].sort()).toEqual([...cards].sort());
    expect(specialsOf(deck, catalog)).toHaveLength(3);
    expect(slotsAreValid(deck)).toBe(true);
  });

  it("uses no special forms before arena 3", () => {
    expect(arrangeDeck(ids(HOG), catalog, openSlots(2))!.forms).toEqual({});
  });
});

describe("deck rules", () => {
  it("accepts a valid deck", () => expect(codes(plain(ids(HOG)), { collection })).toEqual([]));

  it.each([
    ["card-count", "Hog Rider, Musketeer, Archers, Fireball"],
    ["duplicate", HOG.replace("Cannon", "Skeletons")],
    ["no-win-condition", HOG.replace("Hog Rider", "Knight")],
    ["no-spell", HOG.replace("Fireball", "Rage").replace("The Log", "Archers")],
    ["anti-air", HOG.replace("Musketeer", "Knight")],
    ["not-owned", HOG.replace("Musketeer", "Magic Archer")],
    ["slots", "Hog Rider, Archer Queen, Skeleton King, Golden Knight, Ice Spirit, Musketeer, Fireball, The Log"],
  ])("explains %s", (code, list) => {
    const issues = engine.check(plain(ids(list)), { collection });
    expect(issues.map((i) => i.code)).toContain(code);
    for (const i of issues) expect(i.message.length).toBeGreaterThan(10);
  });

  it("reports excluded and unknown cards", () => {
    expect(codes(plain(ids(HOG)), { excluded: new Set([id("Cannon")]) })).toEqual(["excluded"]);
    expect(codes(plain([...ids(HOG).slice(1), 1]))).toContain("unknown-card");
  });

  it("does not change the deck it checks", () => {
    const deck = plain(ids("Hog Rider, Knight"));
    engine.check(deck);
    expect(deck.cards).toEqual(ids("Hog Rider, Knight"));
  });
});

describe("numbers", () => {
  it("counts cycle as the four cheapest cards", () => {
    const m = engine.metrics(plain(ids(HOG)));
    expect(m.cycle).toBe(1 + 1 + 2 + 2);
    expect(m.averageElixir).toBeCloseTo(21 / 8);
  });

  it("handles a card without an elixir cost", () => {
    const m = engine.metrics(plain(ids(HOG.replace("Skeletons", "Mirror"))));
    expect(m.averageElixir).toBeCloseTo(20 / 7);
    expect(m.cycle).toBe(1 + 2 + 2 + 3);
  });

  it("counts games with the same deck in any order", () => {
    const hog = engine.metaDecks[0]!.meta;
    expect(engine.metrics(plain([...hog.cards].reverse())).exactGames).toBe(hog.games);
  });

  it("keeps every score between 0 and 100", () => {
    for (const { deck } of engine.metaDecks) {
      const m = engine.metrics(deck, collection);
      for (const v of [m.winRate, m.consistency, m.confidence, m.attackDefence, m.f2p]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(100);
      }
    }
  });

  it("gives chances that add up to 100% and 50% against itself", () => {
    for (const { deck: a } of engine.metaDecks)
      for (const { deck: b } of engine.metaDecks)
        expect(engine.predict(a, b) + engine.predict(b, a)).toBeCloseTo(100, 9);
    const mirror = engine.metaDecks[0]!.deck;
    expect(engine.predict(mirror, mirror)).toBeCloseTo(50, 9);
  });

  it("gives the same answer in the fast table and the plain formula", () => {
    const { deck } = engine.metaDecks[3]!;
    for (const m of engine.matchups(deck)) expect(m.winRate).toBeCloseTo(engine.predict(deck, m.deck), 9);
  });
});

describe("deck link", () => {
  it("holds the eight ids in order", () => {
    expect(deckLink([1, 2, 3])).toBe("https://link.clashroyale.com/deck/en?deck=1;2;3");
  });
});

describe("search", () => {
  it("suggests 3 known and 2 experimental decks for the sample player", () => {
    const start = performance.now();
    const { decks } = search.recommend();
    expect(performance.now() - start).toBeLessThan(3000);
    expect(decks.map((d) => d.experimental)).toEqual([false, false, false, true, true]);
    expect(search.recommend().decks).toEqual(decks);
  });

  it("makes no invalid deck for 200 random collections", { timeout: 300_000 }, () => {
    const random = seededRandom(42);
    let total = 0;
    let short = 0;
    let large = 0;
    let largeEmpty = 0;
    for (let n = 0; n < 200; n++) {
      const share = 0.1 + 0.9 * random();
      const owned = new Map<number, OwnedCard>();
      for (const c of catalog.values())
        if (random() < share)
          owned.set(c.id, { id: c.id, level: 9 + Math.floor(random() * 8), forms: c.forms.filter(() => random() < 0.5) });
      const mine: Collection = owned;
      const open = [undefined, 1, 4, 7, 12][n % 5];
      const slots = openSlots(open);
      const s = createSearch(engine, { collection: mine, slots });
      const { decks, notes } = s.recommend();
      if (decks.length < 5) {
        short++;
        expect(notes.length).toBeGreaterThan(0);
      }
      if (owned.size >= 60 && slots.length === 3) {
        large++;
        if (!decks.length) largeEmpty++;
      }
      decks.forEach((d, i) => {
        total++;
        expect(engine.check(d.deck, { collection: mine, slots })).toEqual([]);
        expect(slotsAreValid(d.deck, slots.length)).toBe(true);
        for (const other of decks.slice(i + 1))
          expect(sharedCards(d.deck.cards, other.deck.cards)).toBeLessThanOrEqual(5);
      });
    }
    console.log(`200 collections: ${total} decks, ${short} collections with fewer than 5, ${largeEmpty}/${large} larger collections with none`);
    // Small random collections rarely hold a known deck; larger ones must get something.
    expect(large).toBeGreaterThan(30);
    expect(largeEmpty).toBe(0);
  });

  it("keeps named cards and never returns an excluded card", () => {
    const excluded = new Set(ids("Fireball, The Log"));
    const built = search.buildAround({ locked: ids("Hog Rider, Tesla"), excluded });
    if ("failure" in built) throw new Error(built.failure);
    expect(built.deck.cards).toEqual(expect.arrayContaining(ids("Hog Rider, Tesla")));
    for (const card of excluded) expect(built.deck.cards).not.toContain(card);
    const better = search.improve(built, { locked: ids("Hog Rider, Tesla"), excluded });
    if (better) {
      expect(better.metrics.score).toBeGreaterThan(built.metrics.score);
      for (const card of excluded) expect(better.deck.cards).not.toContain(card);
    }
  });

  it("explains why it cannot build", () => {
    expect(search.buildAround({ locked: ids("Sparky") })).toEqual({ failure: "not-owned", cards: ids("Sparky") });
    expect(search.buildAround({ locked: ids("Archer Queen, Skeleton King, Golden Knight") })).toMatchObject({ failure: "no-valid-deck" });
  });
});

describe("catalog", () => {
  it("treats a new API card as unknown until it has a role", () => {
    const c = buildCatalog([{ id: 28999999, name: "New Spell", rarity: "epic", maxLevel: 11 }], {});
    expect(c.get(28999999)).toMatchObject({ type: "spell", elixir: null, roles: [] });
  });
});
