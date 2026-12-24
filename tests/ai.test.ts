import { NextRequest } from "next/server.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plainText, problemWith, readChoice, soundPart, wronglyCheaper } from "../src/chat/ai.ts";
import { allData, battleLines, cardLines, deckLine, matchupLines } from "../src/chat/data.ts";
import { readIdeas, testIdeas, type Idea } from "../src/chat/ideas.ts";
import { TEXT } from "../src/chat/text.ts";
import { buildCollection, createSearch, deckLink, type Deck } from "../src/engine/index.ts";
import { EMPTY_CONTEXT, type Reply } from "../src/chat/respond.ts";
import { appFor, currentDeck } from "../src/lib/app.ts";
import { askAi, type Post } from "../src/lib/ask.ts";
import { here, type Work } from "../src/lib/jobs.ts";
import type { Chat } from "../src/lib/store.ts";
import { cookieValue } from "../src/server/pin.ts";
import { ids } from "./helpers.ts";

const app = appFor(null);
const { respond, read } = app.chat;
const EMPTY: Chat = { messages: [], context: EMPTY_CONTEXT };
const textOf = (r: Reply) => r.blocks.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");

describe("the AI's choice", () => {
  it("becomes a question for the engine", () => {
    expect(readChoice({ name: "build_deck", arguments: { language: "nl", cards: ["Hog Rider", "tesla"], without: ["The Log"], style: "fast" } }, read))
      .toEqual({ deck: "chat", keep: [], replace: [], about: "other", parsed: { lang: "nl", intent: "build", cards: ids("Hog Rider, Tesla"), excluded: ids("The Log"), style: "fast" } });
    expect(readChoice({ name: "remove_cards", arguments: { language: "en", cards: ["Fireball"], deck: "own", keep: ["Tesla"] } }, read))
      .toEqual({ deck: "own", keep: ids("Tesla"), replace: [], about: "other", parsed: { lang: "en", intent: "without", cards: [], excluded: ids("Fireball"), style: undefined } });
  });
  it.each([
    ["recommend_decks", {}, { intent: "recommend", cards: [] }],
    ["finish_deck", { cards: ["Hog Rider", "Tesla"] }, { intent: "finish", cards: ids("Hog Rider, Tesla") }],
    ["find_swaps", {}, { intent: "swaps", cards: [] }],
    ["predict_matchup", { cards: ["Golem"] }, { intent: "matchup", cards: ids("Golem") }],
    ["find_counter_decks", {}, { intent: "counter", cards: [] }],
    ["upgrade_cards", {}, { intent: "upgrade", cards: [] }],
    ["clan_war_decks", {}, { intent: "war", cards: [] }],
    ["exclude_cards", { cards: ["Wizard"] }, { intent: "exclude", cards: ids("Wizard") }],
    ["allow_cards", { cards: ["Wizard"] }, { intent: "allow", cards: ids("Wizard") }],
    ["set_priority", { cycle: "high", f2p: "enormous" }, { intent: "priority", cards: [], priorities: { cycle: "high" } }],
  ] as const)("can be a tool of the app: %s", (name, args, parsed) => {
    expect(readChoice({ name, arguments: { language: "nl", ...args } }, read)?.parsed).toEqual({ lang: "nl", excluded: [], ...parsed });
  });
  it.each([
    ["finish_deck", {}],
    ["exclude_cards", { cards: [] }],
    ["set_priority", { cycle: "enormous" }],
    ["build_deck", { cards: ["Fire Wizard King"] }],
    ["remove_cards", {}],
    ["add_cards", { cards: "Hog Rider" }],
  ] as const)("is refused when it makes no sense: %s", (name, args) => {
    expect(readChoice({ name, arguments: args }, read)).toBeNull();
  });
});

describe("checking an explanation", () => {
  const facts = 'Deck "Your idea": Hog Rider, Mini P.E.K.K.A, The Log. Win rate 53.2%, average elixir 3.25. Confidence 71 out of 100. \nHard matchup: Golem Beatdown.\nTesla: used in 12.5% of decks, Ranked win rate 51.5%.\nTesla, The Log, Golem: win rate 61.5% over 20 games, used in 3.5% of decks.';
  const check = (text: string, question = "Hog and Tesla?") => problemWith(text, facts, question, read, app.engine.cardName);
  it.each([
    "Your Hog Rider deck wins 53.2% of its games. It costs 3.25 elixir.",
    "Je Hog Rider-deck wint 53,2 procent. Mini P.E.K.K.A houdt tanks tegen. The Log helpt ook.",
    "Tesla is not in it. I would watch out for Golem Beatdown.",
    "Watch the Golem's push, says Mini P.E.K.K.A's fan. The Hog Rider/Tesla pair is fine.",
    "Tesla zit in 12,5% van de decks en wint 51,5%.",
    "The deck with Golem and Tesla wins 61.5%.",
    "A deck has 8 cards, and the win rate is 53.2.",
  ])("accepts: %s", (text) => expect(check(text)).toBeNull());
  it.each([
    ["It wins 54% of its games.", "54%"],
    ["It wins 71% of its games.", "71%"],
    ["It wins about fifty percent.", "digits"],
    ["Hog Rider is in 12.5% of decks.", "belongs to something else"],
    ["Tesla wint 12,5% van de potjes.", "how often a card is used"],
    ["Tesla has a win rate of 12.5%.", "how often a card is used"],
    ["Hog Rider with Tesla wins 61.5%.", "belongs to something else"],
    ["Add Fireball to it.", "Fireball"],
    ["You could add Shadow Phoenix to it.", "Phoenix"],
    ["", "empty"],
  ])("refuses: %s", (text, why) => expect(check(text)).toContain(why));
  it("leaves out only the sentences that are wrong, but not the answer itself", () => {
    const part = (text: string, kind: "answer" | "change" = "answer") => soundPart(text, check, kind);
    const [good, more, wrong] = ["Hog Rider attacks.", "Mini P.E.K.K.A defends.", "It wins 99%."];
    expect(part(`${good} ${wrong}\n\n${more}`)).toBe(`${good}\n\n${more}`);
    expect(part(`${wrong} ${good} ${more}`)).toBe("");
    expect(part(`${good} ${wrong} ${wrong}`)).toBe("");
    expect(part(`${good} Dit is een van de sterkste decks in de meta. ${more}`, "change")).toBe(`${good} ${more}`);
    expect(check("Veel Teslas en Hog Riders.")).toBeNull();
  });
  it("shows plain text", () => expect(plainText("## Idea\n**Hog Rider** is fast\n* one\n- two")).toBe("Idea\nHog Rider is fast\n• one\n• two"));
  it("accepts the calculated text itself", () => {
    for (const question of ["build something around Hog and Tesla", "ik speel graag verdedigend"]) {
      const reply = respond(question);
      const facts = [textOf(reply), ...reply.blocks.flatMap((b) => (b.type === "deck" ? [deckLine(app, b.title, b.deck)] : []))].join("\n");
      expect(problemWith(textOf(reply), facts, question, read, app.engine.cardName)).toBeNull();
    }
  });
});

describe("what the AI gets to see", () => {
  const data = allData(app, currentDeck(app), "Current deck");
  it("holds every kind of statistic, but no names or tags", () => {
    for (const part of [
      /^Deck "Current deck": .*Predicted win rate \d+\.\d%(?: \(by its cards alone \d+\.\d%\))?, score/m, /^Hard matchup for "Current deck": .+ \(.+\), predicted win rate/m, /^Weak spot: /m,
      /^UPGRADES\nThe app cannot tell yet how much a card level is worth/m,
      /^.+: win rate [\d.]+% over [\d,]+ games, used in [\d.]+% of decks\. (?:The player has all 8 cards at level 16|The player does not own .+|Not at level 16 yet: .+ at level \d+)/m,
      /^POPULAR DECKS IN RANKED, from [\d,]+ battles$/m, /^POPULAR DECKS IN TROPHY ROAD/m, /^(?:Won|Lost|Draw) \d-\d, .+ ago, with the .+ deck.* against .+\.$/m, /^All \d+ together: \d+ won, \d+ lost/m,
      /^Hog Rider: 4 elixir; win condition.*; player has it at level \d+; Ranked: used in \d+\.\d% of decks, Ranked win rate \d+\.\d%; Trophy Road: /m,
    ]) expect(data).toMatch(part);
    for (const card of app.engine.catalog.values()) expect(data).toContain(`\n${card.name}: `);
    const people = [app.player.name, app.player.tag, ...app.battles.flatMap((b) => [...b.team, ...b.opponent].map((s) => s.name))];
    for (const person of people) expect(data).not.toContain(person);
  });
  it("fits in one request, also with every card of the game", () => expect(data.length).toBeLessThan(45_000));
});

describe("the counted battles", () => {
  const card = (id: number) => ({ id, name: "", level: 1, maxLevel: 1 });
  const [mine, other] = [currentDeck(app).cards, ids("Golem, Witch, Bats, Zap, Tornado, Lumberjack, Guards, Arrows")];
  const battle = (crowns: [number, number], hoursAgo: number, extra: object = {}, cards = mine) => ({
    type: "pathOfLegend",
    battleTime: new Date(Date.UTC(2026, 11, 22, 12) - hoursAgo * 3_600_000).toISOString().replace(/[-:]/g, ""),
    team: [{ name: "Me", crowns: crowns[0], cards: cards.map(card) }],
    opponent: [{ name: "Them", crowns: crowns[1], cards: other.map(card) }],
    ...extra,
  });
  const lines = (battles: ReturnType<typeof battle>[]) => battleLines({ ...app, battles }, Date.UTC(2026, 11, 22, 12));
  it("counts per deck, per opposing card and in total", () => {
    const text = lines([battle([1, 0], 0), battle([0, 1], 5), battle([1, 3], 30), battle([1, 1], 80, { type: "x" }), battle([0, 1], 90, {}, other)]).join("\n");
    expect(text).toContain("All 5 together: 1 won, 3 lost, 1 drawn, so more lost than won.");
    expect(text).toMatch(/^Used the .+ deck: .+ In these battles: 1 won, 2 lost, 1 drawn\.$/m);
    expect(text).toMatch(/^Used the Golem .*deck: .+ In these battles: 0 won, 1 lost\.$/m);
    expect(text).toContain("The opponent had Golem in 3 lost and 1 won battles.");
    expect(text).toMatch(/^What the opponents had in the 2 lost with the .+ deck: Win conditions in 2 of 2 \(Golem\); Flying cards in 2 of 2 \(Bats\)/m);
    expect(text).toMatch(/^Won 1-0, Ranked, less than an hour ago, with the .+ deck against Golem/m);
    expect(text).toMatch(/^Lost 1-3, Ranked, 30 hours ago/m);
    expect(text).toMatch(/^Draw 1-1, Other mode, 3 days ago/m);
    expect(text).not.toMatch(/Them|Me\b/);
  });
  it("leaves out duels and says nothing without battles", () => {
    expect(lines([battle([2, 0], 1, {}, [...mine, ...other])])).toEqual([]);
    expect(lines([])).toEqual([]);
  });
  it("names every matchup once, hardest first", () => {
    const found = matchupLines(app, "X", currentDeck(app));
    const names = found.map((l) => /": (.+?) \(/.exec(l)![1]);
    expect(new Set(names).size).toBe(names.length);
    const rates = found.filter((l) => l.startsWith("Hard")).map((l) => Number(/([\d.]+)%/.exec(l)![1]));
    expect(rates).toEqual(rates.toSorted((a, b) => a - b));
  });
});

describe("ideas of the AI", () => {
  const base = app.search.measure(respond("build something around Hog and Tesla").context.deck!);
  const [hog, first] = [ids("Hog Rider")[0]!, base.deck.cards.find((c) => !ids("Hog Rider, Tesla").includes(c))!];
  const name = app.engine.cardName;
  const options = { locked: [hog], excluded: [] as number[], cheaper: false };
  const spare = app.search.pool().filter((c) => !base.deck.cards.includes(c));
  const all = spare.map((c) => ({ remove: [first], add: [c], explanation: "" }));

  it("are only read when every card exists and the numbers match", () => {
    expect(readIdeas([{ remove: [name(first)], add: ["Rocket"], explanation: "Finishes towers." }], read)).toEqual([{ remove: [first], add: ids("Rocket"), explanation: "Finishes towers." }]);
    for (const bad of [null, "x", [{ remove: ["Fire King"], add: ["Rocket"] }], [{ remove: [], add: [] }], [{ remove: [name(first)], add: ["Rocket", "Zap"] }], [7]])
      expect(readIdeas(bad, read)).toEqual([]);
  });
  it("are measured by the engine and never break a rule", () => {
    const tested = testIdeas(app, base, all, options);
    expect(tested.length).toBeGreaterThan(5);
    for (const { built, better } of tested) {
      expect(app.engine.check(built.deck, { collection: app.collection, slots: app.slots })).toEqual([]);
      expect(built.metrics).toEqual(app.engine.metrics(built.deck, app.collection));
      if (better) expect(built.metrics.score).toBeGreaterThan(base.metrics.score);
    }
  });
  it("may break the app's own rules only when the deck already did, or when the player asks for it", () => {
    const deck = (cards: string) => app.search.measure({ cards: ids(cards), forms: {} });
    const [hogless, single] = [deck("Hog Rider, Musketeer, Knight, Cannon, Fireball, The Log, Skeletons, Ice Golem"), deck("Hog Rider, Musketeer, Archers, Cannon, Fireball, The Log, Skeletons, Ice Golem")];
    const test = (from: typeof base, out: string, into: string, replace: number[] = []) => testIdeas(app, from, [{ remove: ids(out), add: ids(into), explanation: "" }], { locked: [], excluded: [], cheaper: false, replace });
    expect(test(hogless, "Knight", "Valkyrie")[0]!.breaks).toEqual(["anti-air"]);
    expect(test(single, "Archers", "Valkyrie")).toEqual([]);
    expect(test(single, "Archers", "Valkyrie", ids("Archers"))[0]!.breaks).toEqual(["anti-air"]);
  });
  it("are dropped when they touch a fixed, excluded, missing or double card", () => {
    const fine = testIdeas(app, base, all, options)[0]!;
    expect(testIdeas(app, base, [fine, fine], options)).toHaveLength(1);
    expect(testIdeas(app, base, [fine], { ...options, excluded: fine.add })).toEqual([]);
    expect(testIdeas(app, base, [fine], { ...options, locked: [first] })).toEqual([]);
    expect(testIdeas(app, base, [{ ...fine, add: [hog] }], options)).toEqual([]);
    const missing = [...app.engine.catalog.keys()].find((c) => !app.search.owns(c));
    if (missing) expect(testIdeas(app, base, [{ ...fine, add: [missing] }], options)).toEqual([]);
    for (const { built } of testIdeas(app, base, all, { ...options, cheaper: true })) expect(built.metrics.averageElixir).toBeLessThan(base.metrics.averageElixir);
  });
});

describe("card levels", () => {
  /** The sample player with some cards at another level in the game. */
  const at = (change: (id: number, level: number) => number) =>
    createSearch(app.engine, { collection: new Map([...app.collection].map(([id, c]) => [id, { ...c, level: change(id, c.level) }])), slots: app.slots });
  const fireball = ids("Fireball")[0]!;
  const search = at((id) => (id === fireball ? 10 : 14));
  const weak = { ...app, search };
  const base = search.measure({ cards: ids("Hog Rider, Tesla, Knight, Goblin Barrel, Bats, The Log, Dart Goblin, Golden Knight"), forms: {} });
  const swap = [{ remove: ids("Golden Knight"), add: [fireball], explanation: "" }];
  const options = { locked: [], excluded: [], cheaper: false };

  it("keep a card that lags far behind out of every suggestion", () => {
    expect([search.tooLow(fireball), search.tooLow(ids("Hog Rider")[0]!), at(() => 10).tooLow(fireball)]).toEqual([true, false, false]);
    expect(testIdeas(weak, base, swap, options)).toEqual([]);
    expect(search.pool()).not.toContain(fireball);
    const found = [...search.recommend().decks, search.improve(base), search.cheaper(base), search.without(base, ids("Golden Knight")), search.buildAround({ locked: ids("Hog Rider") })];
    for (const x of found) if (x && "deck" in x) expect(x.deck.cards).not.toContain(fireball);
  });
  it.each([...app.engine.catalog.values()].map((c) => [c.name, c] as const))("count for every card: %s", (_, card) => {
    // Straight from the shape of the API, where every rarity counts its levels from another start.
    const cards = [...app.engine.catalog.values()].map((c) => {
      const maxLevel = { common: 16, rare: 14, epic: 11, legendary: 8, champion: 6 }[c.rarity];
      return { id: c.id, name: c.name, maxLevel, level: (c.id === card.id ? 11 : 15) + maxLevel - 16 };
    });
    const own = createSearch(app.engine, { collection: buildCollection(cards), slots: app.slots });
    expect(cards.filter((c) => own.tooLow(c.id)).map((c) => c.id)).toEqual([card.id]);
    expect(own.pool()).not.toContain(card.id);
    const from = own.measure({ cards: ids("Hog Rider, Tesla, Knight, Musketeer, Bats, The Log, Skeletons, Ice Golem"), forms: {} });
    if (from.deck.cards.includes(card.id)) return;
    const every = from.deck.cards.map((out) => ({ remove: [out], add: [card.id], explanation: "" }));
    expect(testIdeas({ ...app, search: own, collection: buildCollection(cards) }, from, every, options)).toEqual([]);
  });
  it("still show a low card that the player asks for", () => {
    expect(testIdeas(weak, base, swap, { ...options, named: [fireball] })).toHaveLength(1);
    // Asking to replace a card is not asking for a weak one.
    expect(testIdeas(weak, base, swap, { ...options, replace: ids("Golden Knight") })).toEqual([]);
    const built = search.buildAround({ locked: [fireball] });
    expect("deck" in built && built.deck.cards).toContain(fireball);
  });
  it("leave enough cards for a deck when only a few are high, best first", () => {
    const high = new Set([...app.collection.keys()].slice(0, 12));
    const few = at((id) => (id === fireball ? 5 : high.has(id) ? 15 : 10));
    const { decks } = few.recommend();
    expect(decks.length).toBeGreaterThan(0);
    for (const { deck } of decks) expect(deck.cards).not.toContain(fireball);
  });
  it("are told to the AI", () => {
    expect(cardLines(weak, [fireball])[0]).toMatch(/TOO LOW to use now/);
    expect(cardLines(weak, ids("Hog Rider"))[0]).not.toMatch(/TOO LOW/);
  });
  it("never lets a swap be called cheaper when it is not", () => {
    const same = { ...base.metrics };
    const less = { ...same, averageElixir: same.averageElixir - 0.25 };
    for (const text of ["Lowering your cost helps you cycle back to Hog Rider faster.", "This makes the deck cheaper.", "Zo wordt je deck goedkoper.", "Je cyclet sneller naar Hog Rider."]) {
      expect(wronglyCheaper(text, same, same)).toBe(true);
      expect(wronglyCheaper(text, same, less)).toBe(false);
    }
    expect(wronglyCheaper("Fireball finishes low towers.", same, same)).toBe(false);
    expect(TEXT.en.figures("Your deck", same, same)).toMatch(/Average elixir stays \d\.\d\d\.$/);
    expect(TEXT.nl.figures("Jouw deck", same, less)).toMatch(/gaat van \d\.\d\d naar \d\.\d\d\.$/);
  });
});

describe("asking the AI", () => {
  const choose = (name: string, args: object = {}) => ({ choice: { name, arguments: { language: "en", ...args } } });
  const build = choose("build_deck", { cards: ["Hog Rider", "Tesla"] });
  /** A server that gives these answers, one per request. */
  const server = (...answers: unknown[]) => {
    const sent: Record<string, unknown>[] = [];
    const post: Post = async (_path, body) => {
      sent.push(body as Record<string, unknown>);
      const next = answers.shift();
      return typeof next === "string" ? { error: next as "busy" } : { data: next };
    };
    return { post, sent };
  };
  const ask = (post: Post, message = "something with hog and tesla", chat = EMPTY) => askAi(app, message, chat, post);
  const simple = respond("something with hog and tesla");
  const decksOf = (r: Reply) => r.blocks.flatMap((b) => (b.type === "deck" ? [b] : []));
  const name = app.engine.cardName;
  /** Ideas that the rules allow and that the fixed rules did not find. */
  const swapsFor = (deck: Deck, locked: number[]) => {
    const base = app.search.measure(deck);
    return base.deck.cards
      .filter((c) => !locked.includes(c))
      .flatMap((out) => app.search.pool().map((into) => ({ remove: [out], add: [into], explanation: "" })))
      .filter((i) => testIdeas(app, base, [i], { locked, excluded: [], cheaper: false }).length);
  };
  const said = (i: { remove: number[]; add: number[] }, explanation = "It defends better.") => ({ remove: i.remove.map(name), add: i.add.map(name), explanation });
  const [swap, other] = swapsFor(simple.context.deck!, simple.context.locked) as [Idea, Idea];
  const invention = { analysis: "Hog Rider attacks and Tesla defends.", ideas: [said(swap), said(other)] };

  it("shows the AI's words and idea, with every figure from the engine", async () => {
    const { post, sent } = server(build, invention);
    const steps: string[] = [];
    const { reply, note } = await askAi(app, "something with hog and tesla", EMPTY, post, { onStep: (s) => steps.push(s) });
    expect(note).toBe("");
    expect(reply.blocks.slice(0, simple.blocks.length)).toEqual(simple.blocks);
    expect(reply.blocks[simple.blocks.length]).toEqual({ type: "text", text: "Hog Rider attacks and Tesla defends." });
    const idea = decksOf(reply).at(-1)!;
    expect(idea).toMatchObject({ title: "Gemini's idea", deck: { cards: expect.arrayContaining(swap.add) } });
    const [from, to] = [simple.context.deck!, idea.deck].map((d) => app.search.measure(d).metrics);
    const text = textOf(reply);
    expect(text).toContain(`It defends better.\n\n• ${name(swap.remove[0]!)} → ${name(swap.add[0]!)}\n\nWorked out by the app: predicted win rate ${to!.winRate.toFixed(1)}%, against ${from!.winRate.toFixed(1)}% for "Your idea".`);
    expect(text).toMatch(new RegExp(`other ideas, with their predicted win rate:\\n• ${name(other.remove[0]!)} → ${name(other.add[0]!)}: \\d+\\.\\d%$`));
    expect(sent.map((s) => s.step)).toEqual(["choose", "invent"]);
    expect(sent[1]).toMatchObject({ language: "en", locked: ["Hog Rider", "Tesla"], data: expect.stringContaining("POPULAR DECKS IN RANKED") });
    expect(steps).toEqual(["Thinking…", "Thinking of changes, this can take half a minute…"]);
    expect(JSON.stringify(sent)).not.toContain(app.player.name);
  });
  it("leaves out words that do not match the data, and keeps the worked out idea", async () => {
    const { reply, note } = await ask(server(build, { analysis: "It wins 99.9%.", ideas: [said(swap, "Try the Shadow Dancer too.")] }).post);
    expect(note).toContain("left out");
    expect(textOf(reply)).not.toMatch(/99\.9|Shadow Dancer/);
    expect(textOf(reply)).toContain("Worked out by the app");
    expect(reply.blocks.slice(0, simple.blocks.length)).toEqual(simple.blocks);
  });
  it.each([
    ["the free limit", ["busy"], "free limit"],
    ["no connection", ["offline"], "no connection"],
    ["a strange choice", [{ choice: { name: "launch_rocket" } }], "usable answer"],
    ["the limit halfway", [build, "busy"], "free limit"],
    ["an overloaded model", [build, "unavailable"], "overloaded"],
    ["ideas that break a rule", [build, { analysis: "", ideas: [{ ...said(swap), add: ["Fire King"] }] }], "deck rule"],
    ["no usable ideas", [build, { ideas: "x" }], "deck rule"],
  ])("still answers after %s", async (_name, answers, note) => {
    const answer = await ask(server(...answers).post);
    expect(answer.reply.blocks).toEqual(simple.blocks);
    expect(answer.note).toContain(note);
  });
  it("answers a question with all statistics, and tries once more after a wrong figure", async () => {
    const { post, sent } = server(choose("answer_question", { language: "nl" }), { text: "Het wint 99,9%." }, { text: "Probeer **Mini P.E.K.K.A** tegen tanks." });
    const { reply } = await ask(post, "wat helpt tegen tanks?");
    expect(reply.blocks).toEqual([{ type: "text", text: "Probeer Mini P.E.K.K.A tegen tanks." }]);
    expect(sent[1]).toMatchObject({ language: "nl", facts: expect.stringMatching(/Mini P\.E\.K\.K\.A: .*tank killer/) });
    expect(sent[1]!.facts).toContain("THE PLAYER'S LAST BATTLES");
    expect(sent[2]!.problem).toBe("The figure 99,9% is not in the facts.");
  });
  it("sends how the cards in a question are played, also when the question before it named them", async () => {
    const about = choose("answer_question", { about: "playing" });
    const first = server(about, { text: "Use a building." });
    await ask(first.post, "how do I stop Balloon?");
    expect(first.sent[1]!.facts).toMatch(/^Balloon, how to play it: .+ Weak to: .+/m);
    expect(first.sent[1]!.facts).not.toContain("Golem, how to play it");
    const next = server(about, { text: "Use a building." });
    await ask(next.post, "and what do I do after that?", { ...EMPTY, messages: [{ from: "me", text: "how do I stop Balloon?" }, { from: "app", blocks: [{ type: "text", text: "Use a building." }] }] });
    expect(next.sent[1]!.facts).toContain("\nBalloon, how to play it: ");
  });
  it("adds the counted battles itself, and keeps win rates out of playing tips", async () => {
    const lost = await ask(server(choose("answer_question", { about: "battles" }), { text: "You switch decks a lot." }).post, "why do I lose?");
    expect(textOf(lost.reply)).toMatch(/^You switch decks a lot\.\nCounted by the app, your last \d+ battles without duels: \d+ won, \d+ lost.*\n• .+: \d+ won, \d+ lost/);
    const figure = `Your deck wins ${app.engine.metrics(currentDeck(app), app.collection).winRate.toFixed(1)}%.`;
    const play = await ask(server(choose("answer_question", { about: "playing" }), { text: `Place Tesla in the middle. Defend first. ${figure}` }).post, "how do I play Tesla?");
    expect(textOf(play.reply)).toBe("Place Tesla in the middle. Defend first.");
  });
  it("gives the calculated answer when the words stay wrong", async () => {
    const wrong = { text: "It wins 99.9%." };
    const chat = { messages: [], context: simple.context };
    const rated = await ask(server(choose("rate_deck"), wrong, wrong).post, "what do you think?", chat);
    expect(textOf(rated.reply)).toContain("Predicted win rate");
    expect(rated.note).toContain("left out");
    expect((await ask(server(choose("answer_question"), wrong, wrong).post, "hmm?")).note).toContain("could not be checked");
  });
  it("improves the deck the player uses in the game, and keeps what has to stay", async () => {
    const mine = currentDeck(app);
    const [keep] = mine.cards as [number];
    const idea = swapsFor(mine, [keep])[0]!;
    const { post, sent } = server(choose("improve_deck", { keep: [name(keep)] }), { analysis: "", ideas: [said(idea)] });
    const { reply } = await ask(post, "make my deck better");
    expect(sent[0]!.ownDeck).toEqual(mine.cards.map(name));
    expect(sent[1]).toMatchObject({ locked: [name(keep)], data: expect.stringContaining(deckLine(app, "Current deck", mine)) });
    // The AI's idea comes first, then what the figures alone say.
    expect(decksOf(reply)[0]!.title).toBe("Gemini's idea");
    for (const { deck } of decksOf(reply)) expect(deck.cards).toContain(keep);
    const rated = await ask(server(choose("rate_deck", { deck: "own" }), { text: "Fine." }).post, "and my own deck?", { messages: [], context: simple.context });
    expect(decksOf(rated.reply)[0]!.deck.cards).toEqual(mine.cards);
  });
  it("lets the app answer with its own tools, without the smart model", async () => {
    const jobs: string[] = [];
    const work: Work = (a, job) => (jobs.push(job.type), here(a, job));
    const { post, sent } = server(choose("exclude_cards", { cards: ["Wizard"] }));
    const { reply, note } = await askAi(app, "never use Wizard", EMPTY, post, { work });
    expect(reply.settings).toEqual({ excluded: ids("Wizard") });
    expect([note, sent.length, jobs]).toEqual(["", 1, ["answer"]]);
    // Without knowing what a level does there is no upgrade advice, also not from the AI.
    const upgrade = server(choose("upgrade_cards"));
    expect(textOf((await ask(upgrade.post, "what should I upgrade?")).reply)).toContain("cannot give upgrade advice");
    expect(upgrade.sent).toHaveLength(1);
    const swaps = await ask(server(choose("find_swaps", { deck: "own" })).post, "swaps for my deck");
    expect(swaps.reply.context.deck).toEqual(currentDeck(app));
  });
  it("opens a deck link itself, and sends only the words to the AI", async () => {
    const deck = simple.context.deck!;
    const { post, sent } = server(choose("rate_deck"), { text: "Fine." });
    const { reply } = await ask(post, `is this good? ${deckLink(deck.cards)}`);
    expect(sent[0]).toMatchObject({ message: "is this good?", deck: expect.arrayContaining(deck.cards.map(name)) });
    expect(JSON.stringify(sent)).not.toContain("link.clashroyale");
    expect(textOf(reply)).toContain("the deck from your link");
    expect(decksOf(reply)[0]!.deck.cards.toSorted()).toEqual(deck.cards.toSorted());
    const alone = server("busy");
    expect((await ask(alone.post, deckLink(deck.cards))).reply.intent).toBe("rate");
  });
  it("gives the same answer when the work was done by a worker, which returns copies", async () => {
    const work: Work = async (a, job) => structuredClone(await here(a, job));
    // No valid deck can be made, so there is nothing to think of changes for.
    const { post, sent } = server(choose("remove_cards", { cards: ["Wizard"] }), invention);
    const context = { ...simple.context, deck: simple.context.deck! };
    await askAi(app, "without Wizard", { messages: [], context }, post, { work });
    expect(sent).toHaveLength(simple.context.deck!.cards.includes(ids("Wizard")[0]!) ? 2 : 1);
    const again = await askAi(app, "something with hog and tesla", EMPTY, server(build, invention).post, { work });
    expect(again.reply).toEqual((await ask(server(build, invention).post)).reply);
    // Asking for the same deck once more is still a question for the AI.
    const twice = server(build, invention);
    await askAi(app, "something with hog and tesla", { messages: [], context: again.reply.context }, twice.post, { work });
    expect(twice.sent).toHaveLength(2);
  });
  it("goes on with the AI's own idea when the player likes it", async () => {
    const first = await ask(server(build, invention).post);
    const idea = decksOf(first.reply).at(-1)!.deck;
    const chat = { messages: [{ from: "app" as const, blocks: first.reply.blocks }], context: first.reply.context };
    const { post, sent } = server(choose("rate_deck", { deck: "idea" }), { text: "Fine." });
    const { reply } = await ask(post, "tell me more about your idea", chat);
    expect(sent[0]!.ideaDeck).toEqual(idea.cards.map(name));
    expect(reply.context.deck).toEqual(idea);
  });
  it("greets and declines without spending an answer of the smart model", async () => {
    for (const [about, text] of [["greeting", "Hoi!"], ["off_topic", "alleen iets van Clash Royale"]] as const) {
      const { post, sent } = server(choose("answer_question", { language: "nl", about }));
      expect(textOf((await ask(post, "hoi")).reply)).toContain(text);
      expect(sent).toHaveLength(1);
    }
  });
  it("explains why cards are there, with their statistics", async () => {
    const { post, sent } = server(choose("explain_cards", { cards: ["Hog Rider"] }), { text: "Hog Rider attacks towers." });
    await ask(post, "why hog?", { messages: [], context: simple.context });
    expect(sent[1]!.facts).toMatch(/^Hog Rider: 4 elixir; .*Ranked: used in/m);
  });
  it("passes on a clear sentence without asking the AI to rewrite it", async () => {
    const { post, sent } = server(choose("build_deck", { cards: ["Hog Rider"], without: ["Hog Rider"] }));
    expect(textOf((await ask(post, "hog without hog")).reply)).toContain("Which one do you want?");
    expect(sent).toHaveLength(1);
  });
});

describe("the chat route", () => {
  const PIN = "correct horse";
  const env = { APP_PIN: PIN, CR_API_KEY: "game-key", GEMINI_API_KEY: "secret-gemini-key", GEMINI_MODEL: "", GEMINI_API_BASE: "" };
  const cookie = `deckmate-unlock=${cookieValue(PIN, env as never)}`;
  beforeEach(() => {
    vi.resetModules();
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const gemini = (...answers: (() => Response | Promise<Response>)[]) => {
    const calls = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => (answers.length > 1 ? answers.shift()! : answers[0]!)());
    vi.stubGlobal("fetch", calls);
    return calls;
  };
  const route = () => import("../src/app/api/chat/route.ts");
  const request = (body?: unknown, withCookie = true) =>
    new NextRequest("http://localhost/api/chat", {
      method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, headers: withCookie ? { cookie } : {},
    });
  const question = { step: "choose", message: "hog deck", cards: ["Hog Rider"], deck: null, recent: [] };
  const called = { status: "requires_action", steps: [{ type: "thought", signature: "x" }, { type: "function_call", id: "1", name: "build_deck", arguments: { cards: ["Hog Rider"] } }] };

  it("is off without the PIN or a key, and then never calls Gemini", async () => {
    const calls = gemini(() => json(called));
    const { GET, POST } = await route();
    expect(await (await GET(request())).json()).toEqual({ ai: true });
    expect(await (await GET(request(undefined, false))).json()).toEqual({ ai: false });
    expect(await (await POST(request(question, false))).json()).toEqual({ error: "locked" });
    vi.stubEnv("GEMINI_API_KEY", "");
    expect(await (await GET(request())).json()).toEqual({ ai: false });
    expect(await (await POST(request(question))).json()).toEqual({ error: "not-configured" });
    expect(calls).not.toHaveBeenCalled();
  });
  it("forces a function call and asks Google not to store it", async () => {
    const calls = gemini(() => json(called));
    const response = await (await route()).POST(request(question));
    expect(await response.json()).toEqual({ choice: { name: "build_deck", arguments: { cards: ["Hog Rider"] } } });
    const [url, init] = calls.mock.calls[0]!;
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(init.headers).toMatchObject({ "x-goog-api-key": "secret-gemini-key" });
    const sent = JSON.parse(init.body as string);
    expect(sent).toMatchObject({ model: "gemini-3.5-flash-lite", store: false, generation_config: { tool_choice: { allowed_tools: { mode: "any" } } } });
    expect(sent.tools.map((t: { name: string }) => t.name)).toEqual(sent.generation_config.tool_choice.allowed_tools.tools);
  });
  const modelsOf = (calls: ReturnType<typeof gemini>) => calls.mock.calls.map(([, init]) => JSON.parse(init.body as string).model as string);
  const say = (text: string) => json({ steps: [{ type: "model_output", content: [{ type: "text", text }] }] });
  it("thinks of changes with the smart model, and with a backup at its limit", async () => {
    const ideas = [{ remove: ["Fireball"], add: ["Rocket"], explanation: "x" }];
    const calls = gemini(() => json({}, 429), () => json({ steps: [{ type: "function_call", id: "1", name: "test_ideas", arguments: { analysis: "a", ideas } }] }));
    const response = await (await route()).POST(request({ step: "invent", message: "better", language: "nl", locked: [], excluded: [], data: "Fireball" }));
    expect(await response.json()).toEqual({ analysis: "a", ideas });
    expect(modelsOf(calls)).toEqual(["gemini-helium", "gemini-3-flash-preview"]);
    expect(JSON.parse(calls.mock.calls[0]![1].body as string).system_instruction).toContain("Dutch");
    vi.stubEnv("GEMINI_MODEL", "gemini-other");
    await (await route()).POST(request({ step: "invent", message: "better", data: "Fireball" }));
    expect(modelsOf(calls)[2]).toBe("gemini-other");
  });
  it("tries the next model when one is overloaded, but not with a refused key", async () => {
    const calls = gemini(() => json({}, 503), () => json({}, 429), () => json(called));
    expect((await (await route()).POST(request(question))).status).toBe(200);
    expect(modelsOf(calls)).toEqual(["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview"]);
    const refused = gemini(() => json({}, 403));
    await (await route()).POST(request(question));
    expect(refused).toHaveBeenCalledTimes(1);
  });
  it("starts a backup when the smart model is slow, but still prefers the smart one", async () => {
    vi.useFakeTimers();
    try {
      const calls = gemini(() => new Promise((done) => setTimeout(() => done(say("smart")), 10_000)), () => say("quick"));
      const answer = (await route()).POST(request({ step: "explain", message: "x", language: "nl", facts: "y" }));
      await vi.advanceTimersByTimeAsync(5000);
      expect(modelsOf(calls)).toEqual(["gemini-helium"]);
      await vi.advanceTimersByTimeAsync(6000);
      expect(await (await answer).json()).toEqual({ text: "smart" });
      expect(modelsOf(calls)).toEqual(["gemini-helium", "gemini-3-flash-preview"]);
    } finally {
      vi.useRealTimers();
    }
  });
  it("sends only the advice that fits the question", async () => {
    const calls = gemini(() => say("x"), () => say("x"));
    for (const kind of ["battles", "other"]) await (await route()).POST(request({ step: "explain", message: "x", kind, facts: "y" }));
    const [battles, other] = calls.mock.calls.map(([, init]) => JSON.parse(init.body as string).system_instruction as string);
    expect(battles).toContain("Why they lose");
    expect(other).not.toContain("Why they lose");
    expect(other).toContain("Best or good deck");
  });
  it("reads the explanation and skips thoughts", async () => {
    gemini(() => json({ status: "completed", steps: [{ type: "thought", summary: [{ type: "text", text: "hmm" }] }, { type: "model_output", content: [{ type: "text", text: "Good " }, { type: "text", text: "deck." }] }] }));
    const response = await (await route()).POST(request({ step: "explain", message: "hog deck", language: "en", facts: "Hog Rider" }));
    expect(await response.json()).toEqual({ text: "Good deck." });
  });
  it.each([
    [() => json({ error: { code: "quota_exceeded", message: "key secret-gemini-key" } }, 429), "busy"],
    [() => json({ error: { code: "permission_denied" } }, 403), "refused"],
    [() => json({ error: { code: "safety" } }, 400), "unavailable"],
    [() => json({ status: "incomplete", steps: [] }), "unexpected"],
    [() => json({ status: "completed", steps: [] }), "unexpected"],
    [() => new Response("<html>"), "unavailable"],
    [() => Promise.reject(Object.assign(new Error("slow"), { name: "TimeoutError" })), "timeout"],
  ])("gives a code and nothing else when Gemini fails (%#)", async (answer, code) => {
    gemini(answer);
    const response = await (await route()).POST(request(question));
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await response.json()).toEqual({ error: code });
  });
  it("refuses a request it does not know", async () => {
    gemini(() => json(called));
    const { POST } = await route();
    for (const body of [{ step: "choose" }, { step: "other", message: "x" }, []]) expect((await POST(request(body))).status).toBe(502);
  });
});
