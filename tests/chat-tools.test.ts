import { describe, expect, it } from "vitest";
import { EMPTY_CONTEXT, createRuleChat, type Block, type ChatContext, type ChatPlayer, type Reply } from "../src/chat/respond.ts";
import type { Lang } from "../src/chat/parse.ts";
import { createEngine, createSearch, deckLink, decksByHeight, SLOT_RULES, type Collection, type Engine, type Search } from "../src/engine/index.ts";
import { sampleEngineData, sampleStats } from "../src/lib/sample.ts";
import { DEFAULT_SETTINGS } from "../src/lib/settings.ts";
import { collection, id, ids } from "./helpers.ts";
import { free, HOG } from "./tools.ts";

/** The sample model, but one that knows what a level is worth. */
const heights = decksByHeight(sampleStats, { mode: "ladder", league: null, rating: 7500 });
const engine = createEngine({ ...sampleEngineData, heights, model: { ...sampleEngineData.model, levelWeight: 0.48 } });
const plain = createEngine(sampleEngineData);

const calls: string[] = [];
const known = new Map<string, unknown>();
/** Writes down which functions are called, and works out the same question only once. */
function watched<T extends object>(target: T, names: readonly (keyof T)[]): T {
  const spy = { ...target };
  for (const name of names) {
    const real = target[name] as (...args: unknown[]) => unknown;
    spy[name] = ((...args: unknown[]) => {
      const key = `${String(name)} ${JSON.stringify(args)}`;
      calls.push(String(name));
      if (!known.has(key)) known.set(key, real(...args));
      return known.get(key);
    }) as T[typeof name];
  }
  return spy;
}
const spied = (from: Engine, mine: Collection = collection) => ({
  engine: watched(from, ["matchups"]),
  search: watched(createSearch(from, { collection: mine }), ["recommend", "finish", "swaps", "counter", "upgrades", "war"]),
});
const player: ChatPlayer = { ready: free(HOG), collection, slots: SLOT_RULES, settings: { ...DEFAULT_SETTINGS, excluded: ids("Rocket") } };
const world = spied(engine);
const chat = createRuleChat(world.engine, world.search as Search, player);
const HERE: ChatContext = { ...EMPTY_CONTEXT, deck: free(HOG) };
const ask = (text: string, context: ChatContext = HERE) => {
  calls.length = 0;
  return chat.respond(text, context);
};
const textOf = (r: Reply) => r.blocks.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
const decksOf = (r: Reply) => r.blocks.flatMap((b) => (b.type === "deck" ? [b.deck] : []));

/** What the player types, which function has to do the work, and what else must be true. */
type Case = [text: string, calls: string, check?: (r: Reply) => void];
const excludes = (...names: string[]) => (r: Reply) => expect(r.settings?.excluded).toEqual(names.flatMap((n) => ids(n)));
const prefers = (wish: object) => (r: Reply) => expect(r.settings?.priorities).toEqual(wish);
const allHave = (...names: string[]) => (r: Reply) => {
  expect(decksOf(r).length).toBeGreaterThan(0);
  for (const deck of decksOf(r)) expect(deck.cards).toEqual(expect.arrayContaining(names.map(id)));
};
/** The same figure as on the Matchups screen. */
const versusGolem = engine.winConditions(free(HOG), collection).find((w) => w.card === id("Golem"))!.winRate.toFixed(1);
const ENGLISH: Case[] = [
  ["What are the best decks for me?", "recommend"],
  ["recommend me some decks", "recommend"],
  ["Finish a deck with Hog Rider and Musketeer", "finish", allHave("Hog Rider", "Musketeer")],
  ["complete Miner, Poison", "finish", allHave("Miner", "Poison")],
  ["Which swaps make this deck better?", "swaps"],
  ["What can I replace Cannon with?", "swaps", (r) => expect(textOf(r)).toContain("Cannon → ")],
  ["swap Cannon for Tesla", "", (r) => expect(textOf(r)).toContain("Cannon → Tesla")],
  ["How does my deck do against Golem?", "", (r) => expect(textOf(r)).toContain(`Against everyone who plays Golem the prediction is ${versusGolem}%`)],
  ["show me the matchups", "matchups"],
  ["What beats this deck?", "counter"],
  ["I keep losing to Mega Knight", "counter"],
  ["Use Tesla instead of Cannon", "", (r) => expect(textOf(r)).toContain("Cannon → Tesla")],
  ["Don't use Mega Knight anymore", "", excludes("Rocket", "Mega Knight")],
  ["Cheap to upgrade is important", "", prefers({ f2p: "high" })],
  ["give me a counter deck against Hog Rider", "counter"],
  ["Never use Mega Knight", "", excludes("Rocket", "Mega Knight")],
  ["exclude Firecracker and Wizard", "", excludes("Rocket", "Firecracker", "Wizard")],
  ["allow Rocket again", "", excludes()],
  ["Set cycle priority to high", "", prefers({ cycle: "high" })],
  ["F2P priority none", "", prefers({ f2p: "none" })],
  ["Which card should I upgrade first?", "upgrades"],
  ["best upgrades", "upgrades"],
  ["Make my clan war decks", "war"],
  ["give me four decks without double cards", "war"],
];
const DUTCH: Case[] = [
  ["Wat zijn de beste decks voor mij?", "recommend"],
  ["raad me eens een paar decks aan", "recommend"],
  ["Maak een deck af met Hog Rider en Musketeer", "finish", allHave("Hog Rider", "Musketeer")],
  ["vul Miner en Poison aan", "finish", allHave("Miner", "Poison")],
  ["Welke wissels maken dit deck beter?", "swaps"],
  ["Waarmee kan ik Cannon vervangen?", "swaps", (r) => expect(textOf(r)).toContain("Cannon → ")],
  ["wissel Cannon voor Tesla", "", (r) => expect(textOf(r)).toContain("Cannon → Tesla")],
  ["Hoe doet mijn deck het tegen Golem?", "", (r) => expect(textOf(r)).toContain(`Tegen iedereen die Golem speelt is de voorspelling ${versusGolem}%`)],
  ["laat de matchups zien", "matchups"],
  ["Wat verslaat dit deck?", "counter"],
  ["Ik verlies steeds van Mega Knight", "counter"],
  ["Tesla in plaats van Cannon", "", (r) => expect(textOf(r)).toContain("Cannon → Tesla")],
  ["gebruik Mega Knight niet meer", "", excludes("Rocket", "Mega Knight")],
  ["Goedkoop om te upgraden is belangrijk", "", prefers({ f2p: "high" })],
  ["welk deck moet ik spelen", "recommend"],
  ["geef me een counterdeck tegen Hog Rider", "counter"],
  ["Gebruik nooit Mega Knight", "", excludes("Rocket", "Mega Knight")],
  ["sluit Firecracker en Wizard uit", "", excludes("Rocket", "Firecracker", "Wizard")],
  ["Rocket mag weer", "", excludes()],
  ["Zet de prioriteit van cycle op hoog", "", prefers({ cycle: "high" })],
  ["F2P is niet belangrijk", "", prefers({ f2p: "none" })],
  ["Welke kaart moet ik eerst upgraden?", "upgrades"],
  ["beste upgrades", "upgrades"],
  ["Maak mijn clan war decks", "war"],
  ["geef me vier decks zonder dubbele kaarten", "war"],
];

describe("tells a tool from an ordinary question", () => {
  it.each([
    ["build a Hog deck but exclude The Log", "build"],
    ["maak een deck met Miner en gebruik nooit Rocket", "build"],
    ["why is Cannon good against Hog Rider?", "why"],
    ["waarom is Cannon goed tegen Hog?", "why"],
    ["make it better against air", "improve"],
    ["beter tegen lucht", "improve"],
    ["upgrade it", "improve"],
    ["give me the best cycle deck", "build"],
    ["wat is het beste deck met Miner", "build"],
    ["without Fireball", "without"],
    ["zonder Fireball", "without"],
  ])("%s", (text, intent) => {
    const reply = ask(text);
    expect(reply.intent).toBe(intent);
    // Only a clear request may change what every deck looks like from now on.
    expect(reply.settings).toBeUndefined();
  });
});

describe("answers with what the app knows", () => {
  const nothing: ChatContext = EMPTY_CONTEXT;
  const [first] = [free(HOG)];
  it("takes the deck from the game when the chat has none, and says so", () => {
    for (const [text, note] of [["what beats my deck", "the one you use in the game"], ["maak het beter", "dat je in het spel gebruikt"]] as const)
      expect(textOf(ask(text, nothing)), text).toContain(note);
    expect(ask("swaps", nothing).context.deck).toEqual(first);
  });
  it("shows several decks with their cards folded, and goes on with the first", () => {
    const reply = ask("recommend some decks");
    const blocks = reply.blocks.filter((b) => b.type === "deck");
    expect(blocks.length).toBeGreaterThan(1);
    expect(blocks.every((b) => b.folded)).toBe(true);
    expect(reply.context.deck).toEqual(blocks[0]!.deck);
    for (const { deck } of blocks) expect(textOf(reply)).toContain(`${world.engine.metrics(deck, collection).winRate.toFixed(1)}%`);
  });
  it("gives four Clan War decks with 32 different cards", () => {
    const decks = decksOf(ask("clan war decks"));
    expect(decks).toHaveLength(4);
    expect(new Set(decks.flatMap((d) => d.cards)).size).toBe(32);
  });
  it("explains why four decks are not possible", () => {
    const few: Collection = new Map([...collection].slice(0, 25));
    const small = createRuleChat(engine, createSearch(engine, { collection: few }));
    const reply = small.respond("clan war decks");
    expect(decksOf(reply)).toEqual([]);
    expect(textOf(reply)).toContain("32");
    expect(textOf(small.respond("maak mijn clan war decks"))).toContain("32");
  });
  it("gives no upgrade advice when the model cannot take levels into account", () => {
    const unsure = createRuleChat(plain, createSearch(plain, { collection }), player);
    for (const text of ["which card should I upgrade?", "welke kaart moet ik upgraden?"]) expect(textOf(unsure.respond(text))).not.toMatch(/level \d/);
    expect(textOf(ask("which card should I upgrade?"))).toMatch(/level \d+ to \d+: \+\d/);
  });
  it("counts the saved decks for upgrades, each only once", () => {
    const saved = [free(HOG), free(ids("Hog Rider, Musketeer, Valkyrie, Tesla, Rocket, The Log, Goblins, Ice Spirit"))];
    expect(textOf(chat.respond("best upgrades", nothing, saved))).toContain("over 2 decks");
  });
  it("puts the deck from a link on the table", () => {
    const deck = free(ids("Hog Rider, Musketeer, Valkyrie, Tesla, Rocket, The Log, Goblins, Ice Spirit"));
    const alone = ask(deckLink(deck.cards), nothing);
    expect(alone.context.deck?.cards.toSorted()).toEqual(deck.cards.toSorted());
    expect(alone.intent).toBe("rate");
    const asked = ask(`wat verslaat dit deck? ${deckLink(deck.cards)}`, nothing);
    expect(calls).toEqual(["counter"]);
    expect(textOf(asked)).toContain("deck uit je link");
  });
  it("says it when a card is not owned, or when something is missing", () => {
    const without: Collection = new Map([...collection].filter(([card]) => card !== id("Tesla")));
    const poor = createRuleChat(engine, createSearch(engine, { collection: without }));
    expect(textOf(poor.respond("swap Cannon for Tesla", HERE))).toContain("Tesla");
    expect(decksOf(poor.respond("swap Cannon for Tesla", HERE))).toEqual([]);
    for (const text of ["finish my deck", "maak mijn deck af", "set the priority of cycle", "swaps"]) expect(textOf(createRuleChat(engine, world.search).respond(text)), text).not.toBe("");
  });
});

describe("a saved idea after a new model", () => {
  /** The same model, but Hog Rider has become a lot worse. */
  const worse = structuredClone(sampleEngineData.model);
  for (const m of worse.members) m.cards[id("Hog Rider")] = (m.cards[id("Hog Rider")] ?? 0) - 0.8;
  const newer = createEngine({ ...sampleEngineData, model: worse });
  const later = createRuleChat(newer, createSearch(newer, { collection }));
  const wins = (blocks: Block[], from: Engine) => blocks.flatMap((b) => (b.type === "deck" ? [from.metrics(b.deck, collection).winRate] : []));

  it.each([["en", "build something around Hog and Tesla", "was"], ["nl", "bouw iets rond Hog en Tesla", "toen je het bewaarde"]] as const)("is worked out again in %s", (lang, prompt, word) => {
    const { blocks } = chat.respond(prompt);
    const before = wins(blocks, engine);
    const now = wins(blocks, newer);
    expect(now[0]!).toBeLessThan(before[0]! - 1);
    const renewed = later.renew({ prompt, blocks, basis: { model: "older", mode: "ranked", wins: before } }, "ranked");
    const text = textOf({ blocks: renewed } as Reply);
    expect(text).toContain(`${now[0]!.toFixed(1)}%`);
    expect(text).toContain(`${before[0]!.toFixed(1)}%`);
    expect(text).toContain(word);
    // A better version keeps the cards the player asked for, or says which one it gives up.
    for (const deck of decksOf({ blocks: renewed } as Reply))
      for (const card of ids("Hog Rider, Tesla").filter((c) => !deck.cards.includes(c))) expect(text).toMatch(new RegExp(`gives up ${engine.cardName(card)}|laat daarom ${engine.cardName(card)} vallen`));
    expect(/What is weak|no clear weak spot/.test(text)).toBe(lang === "en");
  });
  it("compares nothing when the old figures are missing or from another mode", () => {
    const { blocks } = chat.respond("build something around Hog and Tesla");
    for (const basis of [undefined, { model: "older", mode: "ladder" as const, wins: [99.9, 99.9] }])
      expect(textOf({ blocks: later.renew({ prompt: "hog", blocks, basis }, "ranked") } as Reply)).not.toMatch(/saved it|99\.9/);
  });
  it("does not break on an idea without a usable deck", () => {
    expect(textOf({ blocks: later.renew({ prompt: "x", blocks: [{ type: "text", text: "Hello" }] }, "ranked") } as Reply)).toContain("no deck");
    expect(later.renew({ prompt: "x", blocks: [{ type: "deck", title: "Old", deck: { cards: [1, 2, 3, 4, 5, 6, 7, 8], forms: {} } }] }, "ranked")).toHaveLength(1);
  });
});

describe.each([["en", ENGLISH], ["nl", DUTCH]] as [Lang, Case[]][])("calls the right function in %s", (lang, cases) => {
  it.each(cases)("%s", (text, expected, check) => {
    const reply = ask(text);
    expect(calls.join()).toBe(expected);
    expect(reply.context.lang).toBe(lang);
    expect(textOf(reply)).not.toBe("");
    check?.(reply);
  });
});
