import { describe, expect, it } from "vitest";
import { ENOUGH_GAMES, SLOT_RULES, decksByHeight, opponentsFor, placeName, rangeName, type DeckStat, type HeightStats, type Place, type StatsFile } from "../src/engine/index.ts";
import { appFor, basisOf, currentDeck, leagueDoubt, opponentsNote, placeOf, testedHere, usualMode, warApp } from "../src/lib/app.ts";
import { runJob } from "../src/lib/jobs.ts";
import { readBattles, readLive, readModel, readPlayer, readStats, type LiveData } from "../src/lib/live.ts";
import { DEFAULT_SETTINGS, isDefault, readSettings } from "../src/lib/settings.ts";
import { allData } from "../src/chat/data.ts";
import { sampleBattles, sampleEngineData, samplePlayer, sampleStats } from "../src/lib/sample.ts";
import { id, ids } from "./helpers.ts";

const deck = (first: number, games: number): DeckStat => ({ cards: Array.from({ length: 8 }, (_, i) => first + i), forms: {}, games, wins: games / 2 });
const height = (league: number | null, from: number, to: number | null, games: number, ...decks: DeckStat[]): HeightStats => ({ league, from, to, games, decks });
const stats = (mode: "ranked" | "ladder", heights?: HeightStats[]): StatsFile => ({
  ...sampleStats,
  modes: { ...sampleStats.modes, [mode]: { ...sampleStats.modes[mode], heights } },
});
const ladder = (rating: number): Place => ({ mode: "ladder", league: null, rating });
const ranked = (league: number, rating = 0): Place => ({ mode: "ranked", league, rating });

describe("opponents at the player's height", () => {
  const all = stats("ladder", [
    height(null, 6000, 7000, 300, deck(1, 30), deck(20, 10)), height(null, 7000, 8000, 800, deck(1, 5), deck(40, 60)),
    height(null, 8000, 9000, 5000, deck(60, 200)), height(null, 13000, null, 9000, deck(80, 500)),
  ]);
  it("uses only that height when it has enough", () => {
    expect(opponentsFor(all, ladder(8000))).toMatchObject({ exact: true, games: 5000, range: "8,000 to 9,000 trophies", decks: [{ games: 200 }] });
    expect(opponentsFor(all, ladder(13999))).toMatchObject({ exact: true, range: "13,000 trophies and up" });
  });
  it("adds the nearest heights until there is enough, and says so", () => {
    const found = opponentsFor(all, ladder(7100))!;
    expect(found).toMatchObject({ exact: false, ownGames: 800, games: 1100, own: "7,000 to 8,000 trophies", range: "6,000 to 8,000 trophies" });
    // The same deck from two heights counts once, with all its games.
    expect(found.decks.map((d) => [d.cards[0], d.games])).toEqual([[40, 60], [1, 35], [20, 10]]);
    // Someone at the upper end is closer to the next height.
    expect(opponentsFor(all, ladder(7900))!.range).toBe("7,000 to 9,000 trophies");
    expect(opponentsFor(all, ladder(1000))).toMatchObject({ exact: false, ownGames: 0, own: "1,000 trophies", range: "6,000 to 8,000 trophies" });
  });
  it("keeps the leagues of Ranked apart", () => {
    const some = stats("ranked", [height(1, 0, null, 400, deck(1, 9)), height(2, 0, null, 700, deck(2, 9)), height(7, 0, 2000, 100, deck(3, 9)), height(7, 2000, 2400, 5000, deck(4, 9)), height(7, 2400, null, 9000, deck(5, 9))]);
    expect(opponentsFor(some, ranked(1))).toMatchObject({ range: "League 1 (Master I) to League 2 (Master II)", exact: false, games: 1100 });
    expect(opponentsFor(some, ranked(7, 2150))).toMatchObject({ range: "League 7 (Ultimate Champion), rating 2,000 to 2,400", exact: true });
    expect(opponentsFor(some, ranked(7, 1900))).toMatchObject({ range: "League 7 (Ultimate Champion), rating below 2,400", games: 5100, exact: false });
    expect(opponentsFor(some, ranked(6))!.range).toBe("League 7 (Ultimate Champion), rating below 2,400");
  });
  it("still works with statistics from before heights were counted", () => {
    for (const old of [undefined, []]) expect(opponentsFor(stats("ladder", old), ladder(7000))).toMatchObject({ range: "every height", exact: false, games: 18000 });
    expect(opponentsFor({ ...sampleStats, modes: { ...sampleStats.modes, ladder: { battles: 0, from: null, to: null, periods: [], decks: [] } } }, ladder(7000))).toBeNull();
  });
  it("adds the sample of all other decks, each for as many people as it stands for", () => {
    const others = (players: number, ...first: number[]) => ({ players, decks: first.map((n) => ({ cards: deck(n, 0).cards, forms: {} })) });
    const [low, high] = [{ ...height(null, 6000, 7000, 600, deck(1, 30)), others: others(90, 200, 300, 400) }, { ...height(null, 7000, 8000, 800, deck(1, 5)), others: others(10, 500) }];
    expect(opponentsFor(stats("ladder", [low, high]), ladder(7100))!.others.map((d) => [d.cards[0], d.players])).toEqual([[200, 30], [300, 30], [400, 30], [500, 10]]);
    // Half a sample would make the decks of one height count for too much.
    expect(opponentsFor(stats("ladder", [low, { ...high, others: undefined }]), ladder(7100))!.others).toEqual([]);
    const file = stats("ladder", [low, high]);
    expect(readStats(JSON.parse(JSON.stringify(file)))).toEqual(JSON.parse(JSON.stringify(file)));
    for (const bad of [{ players: 9 }, { players: "9", decks: [] }, { players: 9, decks: [{ cards: [1], forms: {} }] }, []])
      expect(readStats(stats("ladder", [low, { ...high, others: bad as never }]))).toBeNull();
  });
  it("tells how often each card is met, when that was counted at every one of these heights", () => {
    const others = { players: 60, decks: [] };
    const low = { ...height(null, 6000, 7000, 600, { ...deck(1, 30), players: 40 }), others, cards: [[1, 40], [99, 30]] as [number, number][] };
    const high = { ...height(null, 7000, 8000, 800, { ...deck(1, 5), players: 40 }), others, cards: [[1, 50]] as [number, number][] };
    expect([...opponentsFor(stats("ladder", [low, high]), ladder(7100))!.met!]).toEqual([[1, 90 / 200], [99, 30 / 200]]);
    expect(opponentsFor(stats("ladder", [low, { ...high, cards: undefined }]), ladder(7100))!.met).toBeNull();
    const file = stats("ladder", [low, high]);
    expect(readStats(JSON.parse(JSON.stringify(file)))).toEqual(JSON.parse(JSON.stringify(file)));
    for (const bad of [{}, [[1]], [["1", 2]], [[1, "2"]]]) expect(readStats(stats("ladder", [{ ...low, cards: bad as never }]))).toBeNull();
  });
  it("puts what is played nearest to the player first", () => {
    expect(decksByHeight(all, ladder(8100)).map((decks) => decks[0]!.cards[0])).toEqual([60, 1, 1, 80]);
    expect(decksByHeight(stats("ladder", undefined), ladder(8100))).toEqual([]);
  });
  it("names heights in words", () => {
    expect(rangeName(height(null, 0, 3000, 0))).toBe("below 3,000 trophies");
    expect(rangeName(height(7, 0, 2000, 0), height(7, 2400, null, 0))).toBe("League 7 (Ultimate Champion)");
    expect(rangeName(height(5, 0, null, 0))).toBe("League 5 (Grand Champion)");
    expect([placeName(ladder(7630)), placeName(ranked(3)), placeName(ranked(7, 2150))]).toEqual(["7,630 trophies", "League 3 (Master III)", "League 7 (Ultimate Champion), rating 2,150"]);
  });
});

const live = (extra: Partial<LiveData> = {}): LiveData => ({
  fetchedAt: "2026-12-21T21:00:00Z", player: samplePlayer, battles: sampleBattles, cards: [...sampleEngineData.cards],
  stats: { ...sampleStats, sample: false }, model: null, training: null, ...extra,
});
const settings = (change: object) => ({ ...DEFAULT_SETTINGS, ...change });

describe("opponents that hardly anyone knows", () => {
  const { heights } = sampleStats.modes.ranked;
  // As many people as play all popular decks together, and a deck without a single card that hits air.
  const [mine] = heights!.filter((h) => h.league === 4);
  const people = mine!.decks.reduce((n, d) => n + (d.players ?? d.games), 0);
  const rare = ids("Golem, Knight, Valkyrie, Bomber, Cannon, Skeletons, The Log, Rage");
  const app = (others?: HeightStats["others"]) =>
    appFor(live({ stats: { ...stats("ranked", heights!.map((h) => (h === mine ? { ...h, others } : h))), sample: false }, model: { ...sampleEngineData.model, sample: false } }), settings({ mode: "ranked" }));
  const [before, after] = [app(), app({ players: people, decks: [{ cards: rare, forms: {} }] })];
  const hog = { cards: ids("Hog Rider, Musketeer, Ice Golem, Ice Spirit, Skeletons, Cannon, Fireball, The Log"), forms: {} };

  it("count in every win rate for as often as they are met", () => {
    const [popular, all] = [before, after].map(({ engine }) => engine.metrics(hog).evenWinRate) as [number, number];
    const against = before.engine.against([{ cards: rare, forms: {} }])(hog).mean;
    expect(Math.abs(against - popular)).toBeGreaterThan(1);
    expect(all).toBeCloseTo((popular + against) / 2, 6);
  });
  it("are never shown as a popular deck or a matchup", () => {
    const names = (a: typeof after) => a.engine.matchups(hog).map((m) => m.name).sort();
    expect(names(after)).toEqual(names(before));
    expect(after.engine.field.map((d) => d.deck)).toEqual(before.engine.field.map((d) => d.deck));
    expect([...after.engine.metaDecks, ...after.search.recommend().decks].some((d) => d.deck.cards.toSorted().join() === rare.toSorted().join())).toBe(false);
    const known = new Set(after.engine.field.map((d) => d.meta.name));
    for (const s of after.search.swaps(hog))
      for (const { bestAgainst } of after.engine.explainSwaps(hog, s.built.deck)) if (bestAgainst) expect(known).toContain(bestAgainst);
  });
  it("change what the app says about the opponents", () => {
    expect(opponentsNote(after)).toBe("Every deck is scored against what is played around you: League 4 (Champion), from 3,000 played decks.");
    expect(allData(after, null, "")).toContain("Scores are against a fair sample of what people play at League 4 (Champion)");
  });
});

describe("Clan War", () => {
  const data = live();
  const [ranked, ladder] = (["ranked", "ladder"] as const).map((mode) => appFor(data, settings({ mode }))) as [ReturnType<typeof appFor>, ReturnType<typeof appFor>];
  const decksOf = (app: typeof ranked) => {
    const found = runJob(app, { type: "war" }) as ReturnType<typeof ranked.search.war>;
    return "short" in found ? [] : found.decks;
  };
  it("counts with the player's own trophies, whatever mode is chosen", () => {
    expect([ranked.mode, warApp(ranked).mode]).toEqual(["ranked", "ladder"]);
    expect(warApp(ladder)).toBe(ladder);
    expect(warApp(ranked)).toBe(warApp(ranked));
    expect(warApp(ranked).place).toEqual({ mode: "ladder", league: null, rating: samplePlayer.trophies });
    expect(warApp(ranked).opponents).toEqual(ladder.opponents);
    const decks = decksOf(ranked);
    expect(decks).toHaveLength(4);
    expect(decks).toEqual(decksOf(ladder));
    // Against Ranked opponents the same decks would get other figures, so a mix-up would show.
    const { collection } = ladder;
    for (const d of decks) expect(d.metrics).toEqual(ladder.engine.metrics(d.deck, collection));
    expect(decks.some((d) => ranked.engine.metrics(d.deck, collection).winRate !== d.metrics.winRate)).toBe(true);
  });
  it("keeps excluded cards and priorities", () => {
    const some = appFor(data, settings({ mode: "ranked", excluded: ids("Hog Rider, The Log"), priorities: { cycle: "high" } }));
    expect(warApp(some).settings).toMatchObject({ excluded: ids("Hog Rider, The Log"), priorities: { cycle: "high" } });
    expect(decksOf(some).flatMap((d) => d.deck.cards)).not.toContain(id("Hog Rider"));
  });
  it("gives the same figures in the chat, and says against whom", () => {
    const decks = decksOf(ladder);
    const app = appFor(data, settings({ mode: "ranked" }));
    for (const [text, words] of [["clan war decks", /Trophy Road at [\d,]+ to [\d,]+ trophies\. .*as many trophies as you/], ["maak mijn clan war decks", /Trophy Road gespeeld wordt bij [\d.]+ tot [\d.]+ trofeeën\. .*evenveel trofeeën als jij/]] as const) {
      const { blocks } = app.chat.respond(text);
      const said = blocks.map((b) => (b.type === "text" ? b.text : "")).join("\n");
      expect(said).toMatch(words);
      for (const d of decks) expect(said).toContain(`${d.metrics.winRate.toFixed(1)}%`);
      expect(blocks.filter((b) => b.type === "deck").every((b) => b.war)).toBe(true);
    }
  });
  it("works four saved decks out again as four, also when the mode changed", () => {
    const { blocks } = ranked.chat.respond("clan war decks");
    const idea = { prompt: "clan war decks", blocks, basis: basisOf(ranked, blocks) };
    for (const app of [ranked, ladder]) {
      const renewed = app.chat.renew(idea, app.mode);
      expect((renewed[0] as { text: string }).text.match(/the same as when you saved it/g)).toHaveLength(4);
      const decks = renewed.flatMap((b) => (b.type === "deck" ? [b.deck] : []));
      expect(new Set(decks.flatMap((d) => d.cards)).size).toBe(32);
    }
  });
});

describe("the app for one player", () => {
  it("reads the league from the API, also when there is none", () => {
    const raw = { tag: "#2PYLQ", name: "x", cards: [], trophies: 9000 };
    const league = (x: unknown) => readPlayer({ ...raw, currentPathOfLegendSeasonResult: x })!.currentPathOfLegendSeasonResult;
    expect(league({ leagueNumber: 7, trophies: 2150, rank: null })).toEqual({ leagueNumber: 7, trophies: 2150 });
    for (const none of [null, undefined, {}, "7", { leagueNumber: null }]) expect(league(none)).toBeNull();
    expect(readBattles([{ ...sampleBattles[0], leagueNumber: 6 }])[0]!.leagueNumber).toBe(6);
    // What is stored on the device comes back the same.
    const stored = readLive(JSON.parse(JSON.stringify(live())))!;
    expect(stored.player.currentPathOfLegendSeasonResult).toEqual({ leagueNumber: 4, trophies: 0 });
    expect(stored.stats!.modes.ladder.heights).toHaveLength(3);
  });
  it("follows the mode that is played most, unless the player chooses", () => {
    expect(usualMode(sampleBattles)).toBe("ranked");
    expect(usualMode([])).toBe("ladder");
    const data = live();
    expect(appFor(data)).toMatchObject({ mode: "ranked", place: { league: 4 }, opponents: { exact: true, range: "League 4 (Champion)" } });
    const road = appFor(data, settings({ mode: "ladder" }));
    expect(road).toMatchObject({ mode: "ladder", place: { rating: 7630 }, opponents: { exact: false, ownGames: 300, range: "7,000 to 9,000 trophies" } });
    expect(opponentsNote(road)).toContain("Too little was collected at your own height (7,000 to 8,000 trophies: 300 played decks)");
    expect(opponentsNote(appFor(data))).toBe("Every deck is scored against what is played most around you: League 4 (Champion), from 3,000 played decks.");
    expect(opponentsNote(appFor(null))).toBe("");
  });
  it("gives another score when other decks are played at that height, and the same one everywhere in the app", () => {
    const data = live();
    const [a, b] = [appFor(data), appFor(data, settings({ mode: "ladder" }))];
    const hog = ids("Hog Rider, Musketeer, Ice Golem, Ice Spirit, Skeletons, Cannon, Fireball, The Log");
    const of = (app: typeof a) => app.search.build(hog)!.metrics;
    expect(a.engine.field.map((d) => d.meta.name)).not.toEqual(b.engine.field.map((d) => d.meta.name));
    expect(of(a).consistency).not.toBe(of(b).consistency);
    for (const app of [a, b]) {
      const suggested = app.search.recommend().decks[0]!;
      const { blocks } = app.chat.respond("how good is it", { lang: "en", deck: suggested.deck, locked: [], excluded: [] });
      expect(JSON.stringify(blocks)).toContain(suggested.metrics.winRate.toFixed(1));
      expect(app.search.build(suggested.deck.cards)!.metrics).toEqual(suggested.metrics);
      expect(app.search.measure(suggested.deck).metrics).toEqual(suggested.metrics);
    }
  });
  it("doubts the lowest league only when no Ranked battle backs it up", () => {
    const at = (result: LiveData["player"]["currentPathOfLegendSeasonResult"], battles = sampleBattles) =>
      leagueDoubt(appFor(live({ player: { ...samplePlayer, currentPathOfLegendSeasonResult: result }, battles }), settings({ mode: "ranked" })));
    const none = sampleBattles.filter((b) => b.type === "PvP");
    expect(at({ leagueNumber: 1, trophies: 0 })).toBeNull();
    expect(at({ leagueNumber: 1, trophies: 0 }, none)).toContain("Everyone starts a season in League 1 (Master I)");
    expect(at(null, none)).toContain("gives no Ranked league");
    expect(at({ leagueNumber: 3, trophies: 0 }, none)).toBeNull();
    expect(placeOf({ ...samplePlayer, currentPathOfLegendSeasonResult: null }, "ranked")).toEqual({ mode: "ranked", league: 1, rating: 0 });
  });
  it("shows the own deck with every form that is in a slot, and asks the last battle about cards with both forms", () => {
    const own = ids("Skeletons, Musketeer, Valkyrie, Ice Golem, Cannon, Hog Rider, Fireball, The Log");
    const [skeletons, musketeer, valkyrie] = own as [number, number, number];
    const card = (id: number, evolutionLevel: number) => ({ id, name: "", level: 10, maxLevel: 11, evolutionLevel });
    const player = { ...samplePlayer, currentDeck: own.map((id, i) => card(id, [1, 2, 3, 0, 1][i] ?? 0)) };
    expect(currentDeck({ player, slots: SLOT_RULES, battles: [] }).forms).toEqual({ [skeletons]: "evolution", [musketeer]: "hero", [valkyrie]: "evolution" });
    const side = (cards: typeof player.currentDeck) => ({ name: "", crowns: 1, cards });
    const battle = (cards: typeof player.currentDeck) => ({ type: "pathOfLegend", battleTime: "20261223T100000.000Z", team: [side(cards)], opponent: [side(cards)] });
    const played = own.map((id, i) => card(id, [1, 2, 2][i] ?? 0));
    const hero = { [skeletons]: "evolution", [musketeer]: "hero", [valkyrie]: "hero" };
    expect(currentDeck({ player, slots: SLOT_RULES, battles: [battle(played)] }).forms).toEqual(hero);
    // A battle with the cards in another order was played with other slots.
    expect(currentDeck({ player, slots: SLOT_RULES, battles: [battle(played.toReversed())] }).forms).not.toEqual(hero);
  });
  it("opens every slot in Ranked, and only those of the arena on Trophy Road", () => {
    const data = live({ player: { ...samplePlayer, arena: { name: "Arena 5", rawName: "Arena5" } } });
    expect(appFor(data, settings({ mode: "ranked" })).slots).toHaveLength(3);
    expect(appFor(data, settings({ mode: "ladder" })).slots).toHaveLength(2);
  });
  it("tells the AI about the height, and keeps excluded cards away from chat", () => {
    const app = appFor(live(), settings({ mode: "ladder", excluded: ids("Fireball") }));
    const data = allData(app, null, "x");
    expect(data).toContain("The player plays Trophy Road");
    expect(data).toContain("POPULAR DECKS IN TROPHY ROAD, at 7,000 to 9,000 trophies, from 850 battles");
    expect(data).not.toMatch(/Sample Player|#SAMPLE/);
    const reply = app.chat.respond("build something around Hog and Tesla");
    for (const b of reply.blocks) if (b.type === "deck") expect(b.deck.cards).not.toContain(id("Fireball"));
    const asked = app.chat.respond("build something around Hog and Fireball");
    expect(asked.context.deck!.cards).toContain(id("Fireball"));
  });
  it("looks up how the model was tested at this height", () => {
    const heights = [{ mode: "ranked" as const, league: 4, from: 0, to: null, games: 500, accuracy: 0.57 }];
    const evaluation = {
      accuracy: 0.56, baselineAccuracy: 0.53, logLoss: 0.68, baselineLogLoss: 0.69, trainGames: 20000, testGames: 4000, testFrom: "2026-12-20T00:00:05Z", testTo: "2026-12-21T12:00:00Z",
      unseenDecks: { games: 1, accuracy: 1 }, modes: { ranked: { games: 1, accuracy: 1 }, ladder: { games: 0, accuracy: null } }, calibration: [], heights,
    };
    const model = readModel({ ...sampleEngineData.model, sample: false, trainedAt: "2026-12-21T12:30:00Z", trainedTo: "2026-12-20T00:00:00Z", evaluation });
    expect(testedHere(appFor(live({ model })))).toMatchObject({ games: 500 });
    expect(testedHere(appFor(live({ model }), settings({ mode: "ladder" })))).toBeNull();
    expect(readModel({ ...model, evaluation: { ...evaluation, heights: [{ mode: "x" }] } })).toBeNull();
  });
  it("refuses damaged heights", () => {
    expect(readStats(sampleStats)).not.toBeNull();
    for (const bad of [[{}], [height(1, 0, null, 5, { ...deck(1, 1), cards: [1] })], "x"]) expect(readStats(stats("ranked", bad as HeightStats[]))).toBeNull();
    expect(ENOUGH_GAMES).toBeGreaterThan(300);
  });
});

it("reads settings, and drops what is damaged", () => {
  const good = { mode: "ranked", excluded: [1, 2], priorities: { elixir: "high" }, popular: true };
  expect(readSettings(good)).toEqual(good);
  expect(readSettings({ mode: "x", excluded: [1, 1, "2", null], priorities: { elixir: "huge", cycle: "none", wrong: "high" } })).toEqual({ mode: null, excluded: [1], priorities: {}, popular: false });
  for (const bad of [null, undefined, 3, "x", []]) expect(isDefault(readSettings(bad))).toBe(true);
});
