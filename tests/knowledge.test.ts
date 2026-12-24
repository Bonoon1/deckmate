import { describe, expect, it } from "vitest";
import cardFile from "../data/card-knowledge.json";
import roles from "../data/card-roles.json";
import deckFile from "../data/deck-knowledge.json";
import { problemWith } from "../src/chat/ai.ts";
import { knowledgeLines } from "../src/chat/data.ts";
import { createCardReader } from "../src/chat/cards.ts";
import { kindsOf, knowledgeProblems, readKnowledge, spellsAgainst, worseAgainst, type CardFile, type DeckFile } from "../src/lib/knowledge.ts";
import { engine, id, ids } from "./helpers.ts";

const files = () => structuredClone([cardFile, deckFile]) as unknown as [CardFile, DeckFile];
const book = readKnowledge(...files());
const cards = [...book.cards.values()];
const catalog = [...engine.catalog.values()];
const elixirOf = (card: number) => engine.catalog.get(card)?.elixir;
const read = createCardReader(engine.catalog);

describe("the knowledge files", () => {
  it("cover every card, and name only cards and sources that exist", () => {
    expect(knowledgeProblems(book, catalog)).toEqual([]);
    // The list with roles also has the newest cards, which the sample data misses.
    const names = new Set(cards.map((c) => c.name));
    expect(Object.values(roles).map((r) => r.name).filter((name) => !names.has(name))).toEqual([]);
  });
  it("are refused when something is wrong", () => {
    const broken = (change: (cards: CardFile, decks: DeckFile) => void) => {
      const [a, b] = files();
      change(a, b);
      return knowledgeProblems(readKnowledge(a, b), catalog);
    };
    const knight = String(id("Knight"));
    expect(broken((c) => void delete c.cards[knight])).toContain("Knight has no entry");
    expect(broken((c) => void (c.cards[knight]!.name = "Night"))).toContain(`${knight} is called Knight, not Night`);
    expect(broken((c) => void c.cards[knight]!.play.weakTo.push("Dragon"))).toEqual(["Knight, counters names Dragon, which is no card"]);
    expect(broken((c) => void c.cards[knight]!.play.worksWith.push("Knight"))).toContain("Knight names itself");
    // Strong against a card and weak to it at once.
    expect(broken((c) => void c.cards[knight]!.play.weakTo.push(c.cards[knight]!.play.strongAgainst[0]!))).toContain("Knight, counters names a card twice");
    expect(broken((c) => void (c.cards[knight]!.disputed = ["Zap"]))).toContain("Knight disputes Zap, which it does not name");
    expect(broken((c) => void (c.cards[knight]!.sources = []))).toEqual(["Knight has no source"]);
    expect(broken((_, d) => void (d.kinds[0]!.sources = ["x"]))).toEqual([`${book.kinds[0]!.name} has an unknown source x`]);
  });
  it("never say that two cards both beat each other", () => {
    const both = cards.flatMap((a) => a.play.strongAgainst.filter((name) => book.cards.get(book.idOf.get(name)!)!.play.strongAgainst.includes(a.name)).map((name) => `${a.name} and ${name}`));
    expect(both).toEqual([]);
  });
  it("never let a card that only reaches the ground beat one that flies", () => {
    // Her Bats fly, and what these two copy or speed up can fly as well.
    const others = ["Night Witch", "Clone", "Mirror"];
    const wrong = cards.flatMap((a) => {
      if (others.includes(a.name) || !["ground", "buildings"].includes(a.facts.targets ?? "")) return [];
      return a.play.strongAgainst.filter((name) => book.cards.get(book.idOf.get(name)!)!.facts.flying).map((name) => `${a.name} beats ${name}`);
    });
    expect(wrong).toEqual([]);
  });
});

describe("the kind of a deck", () => {
  it.each([
    ["Hog Rider, Ice Golem, Ice Spirit, Skeletons, Cannon, Musketeer, Fireball, The Log", ["cycle"]],
    ["Goblin Barrel, Princess, Goblin Gang, Knight, Inferno Tower, Rocket, The Log, Ice Spirit", ["bait", "cycle"]],
    ["Golem, Night Witch, Baby Dragon, Lumberjack, Mega Minion, Tornado, Lightning, Barbarian Barrel", ["beatdown"]],
    ["X-Bow, Tesla, Archers, Skeletons, Ice Spirit, Knight, Fireball, The Log", ["siege", "cycle"]],
    ["P.E.K.K.A, Battle Ram, Bandit, Royal Ghost, Electro Wizard, Magic Archer, Fireball, Zap", ["bridge-spam"]],
    ["Lava Hound, Balloon, Mega Minion, Minions, Tombstone, Guards, Fireball, Arrows", ["air"]],
    ["Mega Knight, Wizard, Valkyrie, Hog Rider, Witch, Musketeer, Fireball, Zap", ["control"]],
    ["Hog Rider, Wizard, Valkyrie, Witch, Musketeer, Fireball, Mini P.E.K.K.A, Tesla", []],
  ])("%s", (deck, kinds) => expect(kindsOf(book, ids(deck), elixirOf).map((k) => k.id)).toEqual(kinds));
  it("knows both sides of what the battles show", () => {
    const siege = book.kinds.find((k) => k.id === "siege")!;
    expect(worseAgainst(book, siege).map((k) => k.id).sort()).toEqual(["beatdown", "split"]);
  });
});

describe("spells against a troop at equal levels", () => {
  const kill = (name: string) => spellsAgainst(book, id(name))?.kill;
  it("follows from the figures", () => {
    expect(kill("Skeletons")).toContain("Zap");
    expect(kill("Goblins")).not.toContain("Zap");
    expect(kill("Goblins")).toContain("The Log");
    expect(kill("Archers")).toContain("Arrows");
    expect(kill("Archers")).not.toContain("The Log");
    expect(kill("Musketeer")).not.toContain("Fireball");
    expect(kill("P.E.K.K.A")).toEqual([]);
  });
  it("knows that a rolling spell misses what flies", () => {
    expect(kill("Bats")).toContain("Zap");
    expect(kill("Bats")).not.toContain("The Log");
  });
  it("says nothing about shields, different units, buildings and spells", () => {
    for (const name of ["Guards", "Rascals", "Cannon", "Zap"]) expect(spellsAgainst(book, id(name))).toBeNull();
  });
});

describe("what the AI gets to see of it", () => {
  const deck = { cards: ids("Hog Rider, Ice Golem, Ice Spirit, Skeletons, Cannon, Musketeer, Fireball, The Log"), forms: { [id("Musketeer")]: "hero" as const } };
  it("is only about the deck and the cards and kinds in the question", () => {
    const text = knowledgeLines({ engine }, book, deck, ids("Balloon"), "How do I stop Balloon in a beatdown deck?").join("\n");
    expect(text).toContain("The deck being discussed is this kind of deck: Fast cycle.");
    expect(text).toMatch(/^Beatdown: .+ Tip: /m);
    expect(text).toMatch(/^Balloon, how it works: flies, attacks buildings only/m);
    expect(text).toMatch(/^Balloon, how to play it: .+ Weak to: .+ Common mistake: /m);
    expect(text).toMatch(/^Musketeer: .+ In this deck: Trusty Turret/m);
    expect(text).toMatch(/^Fireball: .+ Does little to: /m);
    expect(text).not.toMatch(/^(?:Golem|Siege|Wizard)\b.*: /m);
    expect(knowledgeLines({ engine }, book, null)).toEqual([]);
  });
  it("keeps apart what the battles contradict", () => {
    const doubted = cards.find((c) => c.disputed && engine.catalog.has(book.idOf.get(c.name)!))!;
    const text = knowledgeLines({ engine }, book, null, [book.idOf.get(doubted.name)!]).join("\n");
    expect(text).toMatch(new RegExp(`(?:Strong against|Weak to), on paper only: .*${doubted.disputed![0]!}.*The collected battles do not show it`));
  });
  it("lets the answer check accept its own sentences", () => {
    for (const card of ["Balloon", "Electro Wizard", "Skeleton Army"]) {
      const facts = knowledgeLines({ engine }, book, deck, [id(card)]).join("\n");
      const { why, mistake } = book.cards.get(id(card))!.play;
      expect(problemWith(`${why} ${mistake}`, facts, card, read, engine.cardName)).toBeNull();
    }
  });
  it("stays small, also for the longest question", () => {
    const longest = catalog.map((c) => ({ id: c.id, size: knowledgeLines({ engine }, book, null, [c.id]).join("\n").length })).sort((a, b) => b.size - a.size);
    const text = knowledgeLines({ engine }, book, { cards: longest.slice(10, 18).map((c) => c.id), forms: {} }, longest.slice(0, 10).map((c) => c.id), book.kinds.map((k) => k.words[0]).join(" "));
    expect(text.join("\n").length).toBeLessThan(15_000);
  });
});
