import { NextRequest } from "next/server.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  autoName, baselineModel, buildCollection, createEngine, hasEstimate, metaDecksFrom, type StatsFile,
} from "../src/engine/index.ts";
import { arenaNumber, isErrorCode, readBattles, readLive, readPlayer, readStats } from "../src/lib/live.ts";
import { sampleBattles, sampleEngineData, samplePlayer } from "../src/lib/sample.ts";
import { createClashClient } from "../src/server/clash.ts";
import { configuredPin, cookieValue, isUnlocked, tryPin } from "../src/server/pin.ts";
import { engine, id, ids } from "./helpers.ts";

const KEY = "secret-api-key";
const PIN = "correct horse";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const cards = { items: sampleEngineData.cards };

/** A client that gets these answers, one per request. */
function client(...answers: (Response | Error)[]) {
  const paths: string[] = [];
  const waits: number[] = [];
  const api = createClashClient({
    key: KEY,
    fetch: async (url) => {
      paths.push(String(url));
      const next = answers.shift();
      if (!next) throw new Error("no answer left");
      if (next instanceof Error) throw next;
      return next;
    },
    wait: async (ms) => waits.push(ms),
  });
  return { api, paths, waits };
}
const timeout = () => Object.assign(new Error("slow"), { name: "TimeoutError" });

describe("game API client", () => {
  it.each([
    ["refused", [json({ reason: "accessDenied" }, 403)]],
    ["not-found", [json({ reason: "notFound" }, 404)]],
    ["busy", [json({}, 429), json({}, 429), json({}, 429)]],
    ["maintenance", [json({}, 503)]],
    ["unavailable", [json({}, 500)]],
    ["timeout", [timeout()]],
    ["unavailable", [new Error("connection reset")]],
    ["unexpected", [new Response("<html>")]],
  ])("%s", async (code, answers) => {
    const error = await client(...answers).api.player("#2PYLQ").catch((e: Error) => e);
    expect(error).toMatchObject({ code, message: code });
    expect(isErrorCode(code)).toBe(true);
    expect(JSON.stringify(error) + String(error)).not.toMatch(/2PYLQ|secret-api-key/);
  });
  it("waits and tries again after a 429", async () => {
    const { api, waits } = client(json({}, 429), json({ ok: 1 }));
    expect(await api.player("#2PYLQ")).toEqual({ ok: 1 });
    expect(waits).toEqual([1000]);
  });
  it("encodes the tag and remembers answers, but not errors", async () => {
    const { api, paths } = client(json({}, 503), json({ n: 1 }));
    await expect(api.battles("#2PYLQ")).rejects.toThrow("maintenance");
    expect(await api.battles("#2PYLQ")).toEqual({ n: 1 });
    expect(await api.battles("#2PYLQ")).toEqual({ n: 1 });
    expect(paths).toHaveLength(2);
    expect(paths[0]).toBe("https://proxy.royaleapi.dev/v1/players/%232PYLQ/battlelog");
  });
});

describe("reading API answers", () => {
  it("keeps an incomplete deck and a player without extras", () => {
    const player = readPlayer({ tag: "#2PYLQ", name: "<b>x</b>", cards: samplePlayer.cards, currentDeck: samplePlayer.currentDeck.slice(0, 5) })!;
    expect(player.currentDeck).toHaveLength(5);
    expect(player).toMatchObject({ trophies: 0, arena: { name: "Unknown arena" }, supportCards: [] });
    const deck = { cards: player.currentDeck.map((c) => c.id), forms: {} };
    expect(engine.check(deck).map((i) => i.code)).toContain("card-count");
  });
  it("refuses answers that are not a player", () => {
    for (const bad of [null, [], {}, { tag: 1 }, { tag: "#A", name: "x" }]) expect(readPlayer(bad)).toBeNull();
  });
  it("drops damaged cards and battles, and tags of others", () => {
    const battle = { ...sampleBattles[0]!, opponent: [{ ...sampleBattles[0]!.opponent[0]!, tag: "#0THER" }] };
    const read = readBattles([battle, null, {}, { type: "PvP", battleTime: "x", team: [], opponent: [] }, { ...battle, type: "boatBattle" }]);
    expect(read).toHaveLength(1);
    expect(JSON.stringify(read)).not.toContain("0THER");
    expect(readPlayer({ tag: "#A", name: "x", cards: [{ id: "1" }, null, samplePlayer.cards[0]] })!.cards).toHaveLength(1);
  });
  it("only accepts card pictures from the official address", () => {
    const read = (medium: string) =>
      readLive({ fetchedAt: "x", player: samplePlayer, battles: [], stats: null, cards: [{ ...cards.items[0], iconUrls: { medium } }] })!.cards[0]!.iconUrls;
    expect(read("https://api-assets.clashroyale.com/cards/300/a.png")).toHaveProperty("medium");
    expect(read("https://example.com/a.png")).toEqual({});
  });
  it("works out the arena for the special slots", () => {
    expect(["TrainingCamp", "Arena7", "Arena_L15", undefined].map(arenaNumber)).toEqual([0, 7, undefined, undefined]);
  });
});

const hog = ids("Skeletons, Musketeer, Ice Golem, Ice Spirit, Hog Rider, Cannon, Fireball, The Log");
const golem = ids("Golem, Night Witch, Baby Dragon, Lumberjack, Mega Minion, Tornado, Lightning, Barbarian Barrel");
const mode = (battles: number) => ({
  battles, from: "2026-12-21T00:00:00Z", to: "2026-12-22T00:00:00Z",
  periods: [{ days: 1, battles, cards: [...hog.map((c) => [c, 5000, 2750]), ...golem.map((c) => [c, 5000, 2250])] as [number, number, number][] }],
  decks: [
    { cards: hog, forms: { [hog[0]!]: "evolution" as const, [hog[1]!]: "hero" as const }, games: 400, wins: 220 },
    { cards: golem, forms: {}, games: 300, wins: 135 },
  ],
});
const stats = (battles = 5000): StatsFile => ({
  formatVersion: 1, sample: false, updatedAt: "2026-12-22T05:20:00Z", collectingSince: "2026-12-21T05:20:00Z",
  modes: { ranked: mode(battles), ladder: mode(0) },
});

describe("collected battles", () => {
  it("checks the stats file", () => {
    expect(readStats(stats())).toEqual(stats());
    for (const bad of [null, {}, { ...stats(), formatVersion: 2 }, { ...stats(), modes: {} }]) expect(readStats(bad)).toBeNull();
  });
  it("needs enough battles for an estimate", () => {
    expect([null, stats(499), stats(500)].map(hasEstimate)).toEqual([false, false, true]);
  });
  it("estimates from card win rates and counts real games", () => {
    const model = baselineModel(stats());
    const real = createEngine({ ...sampleEngineData, model, metaDecks: metaDecksFrom(stats(), engine.catalog) });
    const [a, b] = real.metaDecks.map((m) => m.deck);
    // 55% against 45% per card: the better cards win, by a modest margin.
    expect(real.predict(a!, b!)).toBeGreaterThan(55);
    expect(real.predict(a!, b!)).toBeLessThan(62);
    expect(real.predict(a!, b!) + real.predict(b!, a!)).toBeCloseTo(100, 9);
    expect(real.metrics(a!)).toMatchObject({ exactGames: 800, exactWins: 440 }); // both modes together
    // One simple model cannot confirm itself, so confidence stays limited.
    expect(real.metrics(a!).confidence).toBeLessThanOrEqual(75);
    expect(a!.forms).toMatchObject(stats().modes.ranked.decks[0]!.forms);
  });
  it("lets the real results of a deck outweigh its card average", () => {
    const real = createEngine({ ...sampleEngineData, model: baselineModel(stats()), metaDecks: metaDecksFrom(stats(), engine.catalog) });
    const winRate = (meta: { games: number; wins: number }) =>
      createEngine({ ...sampleEngineData, model: baselineModel(stats()), metaDecks: [{ name: "x", cards: golem, ...meta }] })
        .metrics({ cards: golem, forms: {} }).winRate;
    expect(winRate({ games: 10_000, wins: 6000 })).toBeCloseTo(60, 0);
    expect(winRate({ games: 5, wins: 5 })).toBeLessThan(55);
    // 55% of 400 real games stays close to 55%.
    expect(Math.abs(real.metrics(real.metaDecks[0]!.deck).winRate - 55)).toBeLessThan(1.5);
  });
  it("names decks after their win condition", () => {
    expect(autoName(hog, engine.catalog)).toBe("Hog Rider + Musketeer");
    expect(autoName([1, 2], engine.catalog)).toBe("Unknown deck");
  });
  it("finds roles by name for cards without a confirmed id, and none for unknown cards", () => {
    const extra = [{ id: 26999001, name: "Minion Giant" }, { id: 26999002, name: "Brand New" }].map((c) => ({ ...c, rarity: "rare", maxLevel: 14, elixirCost: 4 }));
    const e = createEngine({ ...sampleEngineData, cards: [...sampleEngineData.cards, ...extra] });
    expect(e.catalog.get(26999001)!.roles).toContain("win-condition");
    const deck = { cards: [...hog.slice(1), 26999002], forms: {} };
    expect(e.check(deck).map((i) => i.code)).toContain("no-role");
    expect(buildCollection([{ id: id("Knight"), name: "Knight", level: 3, maxLevel: 16 }]).size).toBe(1);
  });
});

describe("PIN", () => {
  it("needs at least 8 characters", () => {
    expect(configuredPin({ APP_PIN: "1234567" } as never)).toBeNull();
    expect(configuredPin({} as never)).toBeNull();
    expect(configuredPin({ APP_PIN: "12345678" } as never)).toBe("12345678");
  });
  it("blocks guessing for 15 minutes", () => {
    const env = { APP_PIN: PIN } as never;
    for (let i = 0; i < 8; i++) expect(tryPin("nope", "1.1.1.1", 0, env)).toBe("wrong-pin");
    expect(tryPin(PIN, "1.1.1.1", 1, env)).toBe("too-many-tries");
    expect(tryPin(PIN, "2.2.2.2", 1, env)).toBe("ok");
    expect(tryPin(PIN, "1.1.1.1", 15 * 60_000 + 1, env)).toBe("ok");
  });
  it("only accepts a cookie made with the current PIN and key", () => {
    const env = { APP_PIN: PIN, CR_API_KEY: KEY } as never;
    const cookie = cookieValue(PIN, env);
    expect(isUnlocked(cookie, env)).toBe(true);
    for (const bad of [undefined, "", PIN, cookie.slice(1)]) expect(isUnlocked(bad, env)).toBe(false);
    expect(isUnlocked(cookie, { APP_PIN: "another pin", CR_API_KEY: KEY } as never)).toBe(false);
    expect(isUnlocked(cookie, {} as never)).toBe(false);
  });
});

describe("routes", () => {
  beforeEach(() => void vi.resetModules());
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const post = (path: string, body: unknown, cookie = "") =>
    new NextRequest(`http://localhost${path}`, { method: "POST", body: JSON.stringify(body), headers: cookie ? { cookie } : {} });
  const connect = (answer: (path: string) => Response | Promise<Response>) => {
    vi.stubEnv("CR_API_KEY", KEY);
    vi.stubEnv("APP_PIN", PIN);
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const calls = vi.fn(async (url: string | URL | Request) => answer(String(url)));
    vi.stubGlobal("fetch", calls);
    return calls;
  };
  const world = (path: string) =>
    path.endsWith("/cards") ? json(cards)
    : path.endsWith("/battlelog") ? json(sampleBattles)
    : path.includes("/players/") ? json({ ...samplePlayer, tag: "#2PYLQ", clan: { name: "Private clan" } })
    : json(stats());

  it("does nothing without keys", async () => {
    vi.stubEnv("CR_API_KEY", "");
    vi.stubEnv("APP_PIN", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubGlobal("fetch", async () => json({}, 404));
    const [{ POST }, { GET }] = [await import("../src/app/api/player/route.ts"), await import("../src/app/api/health/route.ts")];
    const response = await POST(post("/api/player", { tag: "#2PYLQ" }));
    expect([response.status, await response.json()]).toEqual([503, { error: "not-configured" }]);
    const no = { configured: false, works: false };
    expect(await (await GET()).json()).toEqual({ services: { gameApi: no, collectedBattles: { configured: true, works: false }, pin: no, gemini: no } });
  });

  it("stays locked without the PIN and never calls the API", async () => {
    const calls = connect(world);
    const { POST } = await import("../src/app/api/player/route.ts");
    const response = await POST(post("/api/player", { tag: "#2PYLQ" }, "deckmate-unlock=wrong"));
    expect([response.status, await response.json()]).toEqual([401, { error: "locked" }]);
    expect(calls).not.toHaveBeenCalled();
  });

  it("goes from PIN to player", async () => {
    connect(world);
    const [unlock, player] = [await import("../src/app/api/unlock/route.ts"), await import("../src/app/api/player/route.ts")];
    expect((await unlock.POST(post("/api/unlock", { pin: "wrong pin" }))).status).toBe(401);
    const opened = await unlock.POST(post("/api/unlock", { pin: PIN }));
    const setCookie = opened.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=strict/i);
    expect(setCookie).not.toContain(PIN);
    const cookie = setCookie.split(";")[0]!;
    const response = await player.POST(post("/api/player", { tag: "2pylq" }, cookie));
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).not.toMatch(/Private clan|secret-api-key/);
    const live = readLive(JSON.parse(body))!;
    expect(live.player.cards).toHaveLength(samplePlayer.cards.length);
    expect(live.battles).toHaveLength(sampleBattles.length);
    expect(live.stats).toEqual(stats());
    expect((await player.POST(post("/api/player", { tag: "hello" }, cookie))).status).toBe(400);
    // What the device has already is not sent again; anything odd in the question changes nothing.
    const again = async (known: unknown) => (await (await player.POST(post("/api/player", { tag: "2pylq", known }, cookie))).json()) as { stats: unknown };
    expect((await again({ stats: stats().updatedAt })).stats).toBeNull();
    for (const known of [{ stats: "older" }, { stats: 5 }, "x", null]) expect((await again(known)).stats).toEqual(stats());
  });

  it("passes on what went wrong, and works without collected battles", async () => {
    const cookie = `deckmate-unlock=${cookieValue(PIN, { CR_API_KEY: KEY } as never)}`;
    connect((path) => (path.endsWith("/cards") ? json(cards) : path.includes("/players/") ? json({}, 404) : json({}, 500)));
    const missing = await (await import("../src/app/api/player/route.ts")).POST(post("/api/player", { tag: "#2PYLQ" }, cookie));
    expect([missing.status, await missing.json()]).toEqual([404, { error: "not-found" }]);
    vi.resetModules();
    connect((path) => (path.includes("stats.json") ? json({}, 404) : world(path)));
    const found = await (await import("../src/app/api/player/route.ts")).POST(post("/api/player", { tag: "#2PYLQ" }, cookie));
    expect(await found.json()).toMatchObject({ stats: null, player: { tag: "#2PYLQ" } });
  });

  it("health says yes or no and nothing else", async () => {
    connect((path) => (path.endsWith("/cards") || path.includes("/models/") ? json({ reason: "accessDenied", message: "Invalid IP 1.2.3.4" }, 403) : json(stats())));
    const text = await (await (await import("../src/app/api/health/route.ts")).GET()).text();
    expect(JSON.parse(text)).toEqual({
      services: { gameApi: { configured: true, works: false }, collectedBattles: { configured: true, works: true }, pin: { configured: true, works: true }, gemini: { configured: true, works: false } },
    });
  });
});
