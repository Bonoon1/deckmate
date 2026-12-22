import { NextRequest } from "next/server.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plainText, problemWith, readChoice } from "../src/chat/ai.ts";
import { allData, battleLines, deckLine, matchupLines } from "../src/chat/data.ts";
import { readIdeas, testIdeas } from "../src/chat/ideas.ts";
import { EMPTY_CONTEXT, type Reply } from "../src/chat/respond.ts";
import { appFor, currentDeck } from "../src/lib/app.ts";
import { askAi, type Post } from "../src/lib/ask.ts";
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
      .toEqual({ ownDeck: false, parsed: { lang: "nl", intent: "build", cards: ids("Hog Rider, Tesla"), excluded: ids("The Log"), style: "fast" } });
    expect(readChoice({ name: "remove_cards", arguments: { language: "en", cards: ["Fireball"], own_deck: true } }, read))
      .toEqual({ ownDeck: true, parsed: { lang: "en", intent: "without", cards: [], excluded: ids("Fireball"), style: undefined } });
  });
  it.each([
    ["build_deck", { cards: ["Fire Wizard King"] }],
    ["remove_cards", {}],
    ["add_cards", { cards: "Hog Rider" }],
  ] as const)("is refused when it makes no sense: %s", (name, args) => {
    expect(readChoice({ name, arguments: args }, read)).toBeNull();
  });
});

describe("checking an explanation", () => {
  const facts = 'Deck "Your idea": Hog Rider, Mini P.E.K.K.A, The Log. Win rate 53.2%, average elixir 3.25. Confidence 71 out of 100. \nHard matchup: Golem Beatdown.\nTesla: used in 12.5% of decks, Ranked win rate 51.5%.';
  const check = (text: string, question = "Hog and Tesla?") => problemWith(text, facts, question, read, app.engine.cardName);
  it.each([
    "Your Hog Rider deck wins 53.2% of its games. It costs 3.25 elixir.",
    "Je Hog Rider-deck wint 53,2 procent. Mini P.E.K.K.A houdt tanks tegen. The Log helpt ook.",
    "Tesla is not in it. I would watch out for Golem Beatdown.",
    "Watch the Golem's push, says Mini P.E.K.K.A's fan. The Hog Rider/Tesla pair is fine.",
    "Tesla zit in 12,5% van de decks en wint 51,5%.",
    "A deck has 8 cards, and the win rate is 53.2.",
  ])("accepts: %s", (text) => expect(check(text)).toBeNull());
  it.each([
    ["It wins 54% of its games.", "54%"],
    ["It wins 71% of its games.", "71%"],
    ["It wins about fifty percent.", "digits"],
    ["Hog Rider is in 12.5% of decks.", "belongs to something else"],
    ["Tesla wint 12,5% van de potjes.", "how often a card is used"],
    ["Tesla has a win rate of 12.5%.", "how often a card is used"],
    ["Add Fireball to it.", "Fireball"],
    ["You could add Shadow Phoenix to it.", "Phoenix"],
    ["", "empty"],
  ])("refuses: %s", (text, why) => expect(check(text)).toContain(why));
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
      /^POPULAR DECKS IN RANKED, from [\d,]+ battles$/m, /^POPULAR DECKS IN TROPHY ROAD/m, /^(?:Won|Lost|Draw) \d-\d, .+ ago, with Played deck \d+ against .+\.$/m, /^All \d+ together: \d+ won, \d+ lost/m,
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
    expect(text).toContain("All 5 together: 1 won, 3 lost, 1 drawn.");
    expect(text).toMatch(/^Played deck 1: .+ In these battles: 1 won, 2 lost, 1 drawn\.$/m);
    expect(text).toMatch(/^Played deck 2: .+ In these battles: 0 won, 1 lost\.$/m);
    expect(text).toContain("The opponent had Golem in 3 lost and 1 won battles.");
    expect(text).toMatch(/^Won 1-0, Ranked, less than an hour ago, with Played deck 1 against Golem/m);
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
  const all = spare.map((c) => ({ remove: [first], add: [c], reason: "" }));

  it("are only read when every card exists and the numbers match", () => {
    expect(readIdeas([{ remove: [name(first)], add: ["Rocket"], reason: "Finishes towers." }], read)).toEqual([{ remove: [first], add: ids("Rocket"), reason: "Finishes towers." }]);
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

describe("asking the AI", () => {
  const choose = (name: string, args: object = {}) => ({ choice: { name, arguments: { language: "en", ...args } } });
  const build = choose("build_deck", { cards: ["Hog Rider", "Tesla"] });
  const none = { ideas: [] };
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
  const decksOf = (r: Reply) => r.blocks.filter((b) => b.type === "deck");
  /** An idea that the rules allow and that the fixed rules did not find. */
  const base = app.search.measure(simple.context.deck!);
  const swap = base.deck.cards
    .filter((c) => !simple.context.locked.includes(c))
    .flatMap((out) => app.search.pool().map((into) => ({ remove: [out], add: [into], reason: "" })))
    .filter((i) => testIdeas(app, base, [i], { locked: simple.context.locked, excluded: [], cheaper: false }).length)[0]!;
  const idea = { remove: swap.remove.map(app.engine.cardName), add: swap.add.map(app.engine.cardName), reason: "It defends better." };

  it("shows the AI's words, the decks of the engine and the AI's own idea", async () => {
    const { post, sent } = server(build, { ideas: [idea] }, { text: "**Hog Rider** and Tesla work well here." });
    const steps: string[] = [];
    const { reply, note } = await askAi(app, "something with hog and tesla", EMPTY, post, (s) => steps.push(s));
    expect(note).toBe("");
    expect(reply.blocks[0]).toEqual({ type: "text", text: "Hog Rider and Tesla work well here." });
    expect(decksOf(reply).slice(0, -1)).toEqual(decksOf(simple));
    expect(decksOf(reply).at(-1)).toMatchObject({ title: "Gemini's idea", deck: { cards: expect.arrayContaining(swap.add) } });
    expect(sent.map((s) => s.step)).toEqual(["choose", "invent", "explain"]);
    expect(sent[1]).toMatchObject({ locked: ["Hog Rider", "Tesla"], data: expect.stringContaining("POPULAR DECKS IN RANKED") });
    expect(sent[2]).toMatchObject({ reason: "It defends better.", facts: expect.stringMatching(/Shown to the player as "Gemini's idea": Score [+−]\d/) });
    expect(steps).toEqual(["Thinking…", "Thinking of changes, this can take half a minute…", "Working them out…", "Writing…"]);
    expect(JSON.stringify(sent)).not.toContain(app.player.name);
  });
  it("shows the calculated idea when the words are refused twice", async () => {
    const { post, sent } = server(build, { ideas: [idea] }, { text: "It wins 99.9%." }, { text: "It wins 98.7%." });
    const answer = await ask(post);
    expect(sent[3]).toMatchObject({ step: "explain", problem: "The figure 99.9% is not in the facts." });
    expect(answer.note).toContain("did not match the calculation");
    expect(answer.reply.blocks.slice(0, simple.blocks.length)).toEqual(simple.blocks);
    expect(textOf(answer.reply)).toMatch(/Gemini thought of this change, and the app worked it out\. Score [+−]\d/);
  });
  it("does without ideas when they fail or break a rule", async () => {
    for (const ideas of ["busy", { ideas: [{ ...idea, add: ["Fire King"] }] }, { ideas: "x" }]) {
      const { reply, note } = await ask(server(build, ideas, { text: "Hog Rider is your win condition." }).post);
      expect([note, decksOf(reply)]).toEqual(["", decksOf(simple)]);
    }
  });
  it.each([
    ["the free limit", ["busy"], "free limit"],
    ["no connection", ["offline"], "no connection"],
    ["a strange choice", [{ choice: { name: "launch_rocket" } }], "usable answer"],
    ["the limit halfway", [build, none, "busy"], "free limit"],
  ])("still answers after %s", async (_name, answers, note) => {
    const answer = await ask(server(...answers).post);
    expect(answer.reply.blocks).toEqual(simple.blocks);
    expect(answer.note).toContain(note);
  });
  it("answers a question with all statistics", async () => {
    const { post, sent } = server(choose("answer_question", { language: "nl" }), { text: "Probeer Mini P.E.K.K.A tegen tanks." });
    const { reply } = await ask(post, "wat helpt tegen tanks?");
    expect(reply.blocks).toEqual([{ type: "text", text: "Probeer Mini P.E.K.K.A tegen tanks." }]);
    expect(sent[1]).toMatchObject({ question: true, facts: expect.stringMatching(/Mini P\.E\.K\.K\.A: .*tank killer/) });
    expect(sent[1]!.facts).toContain("THE PLAYER'S LAST BATTLES");
  });
  it("knows the deck the player uses in the game", async () => {
    const { post, sent } = server(choose("improve_deck"), none, { text: "I tried it." });
    const { reply } = await ask(post, "make my deck better");
    const mine = currentDeck(app).cards;
    expect(sent[0]!.ownDeck).toEqual(mine.map(app.engine.cardName));
    expect(sent[1]!.data).toContain(deckLine(app, "Current deck", currentDeck(app)));
    expect(reply.context.deck!.cards.filter((c) => mine.includes(c)).length).toBeGreaterThanOrEqual(5);
    const chat = { messages: [], context: simple.context };
    const other = server(choose("rate_deck", { own_deck: true }), { text: "Fine." });
    expect((await ask(other.post, "and my own deck?", chat)).reply.context.deck!.cards).toEqual(mine);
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
  it("thinks of changes with the smart model, and with the quick one at its limit", async () => {
    const ideas = [{ remove: ["Fireball"], add: ["Rocket"], reason: "x" }];
    const calls = gemini(() => json({}, 429), () => json({ steps: [{ type: "function_call", id: "1", name: "test_ideas", arguments: { ideas } }] }));
    const response = await (await route()).POST(request({ step: "invent", message: "better", locked: [], excluded: [], data: "Fireball" }));
    expect(await response.json()).toEqual({ ideas });
    expect(calls.mock.calls.map(([, init]) => JSON.parse(init.body as string).model)).toEqual(["gemini-helium", "gemini-3.5-flash-lite"]);
    vi.stubEnv("GEMINI_MODEL", "gemini-other");
    await (await route()).POST(request({ step: "invent", message: "better", data: "Fireball" }));
    expect(JSON.parse(calls.mock.calls[2]![1].body as string).model).toBe("gemini-other");
  });
  const modelsOf = (calls: ReturnType<typeof gemini>) => calls.mock.calls.map(([, init]) => JSON.parse(init.body as string).model as string);
  it("tries again when a model is overloaded, and then takes the spare one", async () => {
    const calls = gemini(() => json({}, 503), () => json(called));
    expect((await (await route()).POST(request(question))).status).toBe(200);
    expect(modelsOf(calls)).toEqual(["gemini-3.5-flash-lite", "gemini-3.5-flash-lite"]);
    const more = gemini(() => json({}, 429), () => json(called));
    expect((await (await route()).POST(request(question))).status).toBe(200);
    expect(modelsOf(more)).toEqual(["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]);
  });
  it("starts the quick model when the smart one is slow, but still prefers the smart one", async () => {
    vi.useFakeTimers();
    try {
      const say = (text: string) => json({ steps: [{ type: "model_output", content: [{ type: "text", text }] }] });
      const calls = gemini(() => new Promise((done) => setTimeout(() => done(say("smart")), 45_000)), () => say("quick"));
      const answer = (await route()).POST(request({ step: "explain", message: "x", language: "nl", facts: "y" }));
      await vi.advanceTimersByTimeAsync(34_000);
      expect(modelsOf(calls)).toEqual(["gemini-helium"]);
      await vi.advanceTimersByTimeAsync(12_000);
      expect(await (await answer).json()).toEqual({ text: "smart" });
      expect(modelsOf(calls)).toEqual(["gemini-helium", "gemini-3.5-flash-lite"]);
    } finally {
      vi.useRealTimers();
    }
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
