import { slotsAreValid } from "./collections.ts";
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
  formsInSlots,
  formsFromFlag,
  gameLevel,
  openSlots,
  readDeckLink,
  specialsOf,
  type Collection,
  type SlotRule,
  type Deck,
} from "../src/engine/index.ts";
import { sampleEngineData } from "../src/lib/sample.ts";
import { collection, engine, id, ids, search } from "./helpers.ts";

const { catalog } = engine;
const HOG = "Hog Rider, Musketeer, Ice Golem, Ice Spirit, Skeletons, Cannon, Fireball, The Log";
const plain = (cards: number[]): Deck => ({ cards, forms: {} });
const codes = (deck: Deck, options = {}) => engine.check(deck, options).map((i) => i.code);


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
    expect(fitSpecials([queen, hero], SLOT_RULES)).toEqual(new Map([[2, queen.id], [1, hero.id]]));
    expect(fitSpecials([queen, evo], SLOT_RULES)).toEqual(new Map([[2, queen.id], [1, evo.id]]));
    expect(fitSpecials([queen, hero, evo], SLOT_RULES)).toBeNull();
    expect(fitSpecials([queen], openSlots(5))).toBeNull();
  });

  it("turns on only the owned forms that are in a slot", () => {
    const [queen, evo, hero] = [id("Archer Queen"), "evolution" as const, "hero" as const];
    const forms = (deck: [number, ...("evolution" | "hero")[]][], slots = SLOT_RULES as SlotRule[]) =>
      formsInSlots(deck.map(([id, ...forms]) => ({ id, forms })), slots);
    // A real deck: five forms owned, two of them in play.
    expect(forms([[1, hero], [2, evo], [queen, evo], [4, evo], [5], [6, evo], [7], [8]])).toEqual({ 2: evo, [queen]: evo });
    expect(forms([[1, evo], [2, hero], [3, evo], [4, evo], [5, hero]])).toEqual({ 1: evo, 2: hero, 3: evo });
    expect(forms([[1, hero], [2, evo], [3, hero]])).toEqual({ 3: hero });
    expect(forms([[1, evo], [queen, evo], [3]])).toEqual({ 1: evo });
    expect(forms([[1, evo], [2, hero], [3, evo]], openSlots(3))).toEqual({ 1: evo });
    expect(forms([])).toEqual({});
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

  it("fills every slot it can, also when the model thinks little of a form", () => {
    const [evo, hero] = ["evolution" as const, "hero" as const];
    const mine: Collection = new Map(ids(HOG).map((id, i) => [id, { id, level: 14, forms: i === 2 || i === 5 ? [evo] : i === 1 ? [hero] : [] }]));
    const [, musketeer, golem, , , cannon] = ids(HOG) as [number, number, number, number, number, number];
    const deck = arrangeDeck(ids(HOG), catalog, SLOT_RULES, { collection: mine, formValue: () => -5 })!;
    // Owned forms count, whether or not the card list knows them.
    expect(deck.forms).toEqual({ [golem]: evo, [musketeer]: hero, [cannon]: evo });
    expect(arrangeDeck(ids(HOG), catalog, openSlots(3), { collection: mine, formValue: (id) => (id === cannon ? -1 : -5) })!.forms).toEqual({ [cannon]: evo });
    // A form that is there already stays, even when another one is worth more.
    expect(arrangeDeck(ids(HOG), catalog, openSlots(3), { collection: mine, formValue: (id) => (id === cannon ? 5 : 0), keep: { [golem]: evo } })!.forms).toEqual({ [golem]: evo });
  });

  it("gives every really played deck back from its link, with the same forms", () => {
    let forms = 0;
    for (const { deck } of engine.metaDecks) {
      const cards = readDeckLink(deckLink(deck.cards))!;
      const owned: Collection = new Map(cards.map((id) => [id, { id, level: 14, forms: deck.forms[id] ? [deck.forms[id]!] : [] }]));
      expect(engine.arrangeLink(cards, owned)).toEqual(deck);
      forms += Object.keys(deck.forms).length;
    }
    expect(forms).toBeGreaterThan(20);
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
    // Decks have to be there within 3 seconds. This counts the time the processor worked on them, because the
    // clock also counts the time spent on other tests that run at the same moment.
    const start = process.cpuUsage();
    const { decks } = search.recommend();
    const { user, system } = process.cpuUsage(start);
    expect((user + system) / 1000).toBeLessThan(3000);
    expect(decks.map((d) => d.experimental)).toEqual([false, false, false, true, true]);
    expect(search.recommend().decks).toEqual(decks);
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
