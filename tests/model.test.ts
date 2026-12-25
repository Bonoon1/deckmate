import { describe, expect, it } from "vitest";
import { deckLine, sourceNote } from "../src/chat/data.ts";
import { compileField, compileOutline, copiedEdge, createEngine, formsFromFlag, forGroup, predict, predictTeams, type Deck, type Form, type ModelFile, type TrainingReport } from "../src/engine/index.ts";
import { appFor, foresee } from "../src/lib/app.ts";
import { readLive, readModel, readTraining, type LiveData } from "../src/lib/live.ts";
import { sampleBattles, sampleEngineData, samplePlayer, sampleStats } from "../src/lib/sample.ts";
import parity from "./fixtures/parity.json";

const evaluation = {
  accuracy: 0.56, baselineAccuracy: 0.53, logLoss: 0.68, baselineLogLoss: 0.69, trainGames: 20000, testGames: 4000,
  testFrom: "2026-12-20T00:00:05Z", testTo: "2026-12-21T12:00:00Z", unseenDecks: { games: 1500, accuracy: 0.55 },
  modes: { ranked: { games: 4000, accuracy: 0.56 }, ladder: { games: 0, accuracy: null } },
  calibration: [{ predicted: 0.56, actual: 0.57, games: 900 }],
};
const model = { ...sampleEngineData.model, sample: false, trainedAt: "2026-12-21T12:30:00Z", trainedTo: "2026-12-20T00:00:00Z", evaluation } as ModelFile;
const training: TrainingReport = { formatVersion: 1, checkedAt: "2026-12-21T12:30:00Z", battles: 24000, needed: 20000, live: true, reason: null, evaluation };
const live = (extra: Partial<LiveData> = {}): LiveData => ({
  fetchedAt: "2026-12-21T21:00:00Z", player: samplePlayer, battles: sampleBattles, cards: [...sampleEngineData.cards],
  stats: sampleStats, model, training, ...extra,
});

describe("trained model", () => {
  it("gives the same outcome as Python, which checks the same file", () => {
    const deck = (cards: number[][]): Deck => {
      const forms: Record<string, Form> = {};
      for (const [id, flag] of cards) for (const form of formsFromFlag(flag)) forms[id!] = form;
      return { cards: cards.map(([id]) => id!), forms };
    };
    const raw = parity.model as unknown as ModelFile;
    const file = forGroup(raw, "ladder");
    const engine = createEngine({ ...sampleEngineData, model: raw });
    for (const { a, b, chance, ranked, top, levels, withLevels } of parity.battles) {
      expect(Math.abs(predict(file, deck(a), deck(b)) - chance)).toBeLessThan(1e-9);
      expect(predict(file, deck(a), deck(b)) + predict(file, deck(b), deck(a))).toBeCloseTo(1, 12);
      expect(Math.abs(predict(forGroup(raw, "ranked"), deck(a), deck(b)) - ranked)).toBeLessThan(1e-9);
      expect(Math.abs(predict(forGroup(raw, "top"), deck(a), deck(b)) - top)).toBeLessThan(1e-9);
      const had = [a, b].map((side, i) => new Map(side.map(([id], j) => [id!, levels[i]![j]!])));
      for (const mode of ["ranked", "ladder", "top"] as const) {
        expect(engine.predictPlayed(deck(a), deck(b), [had[0]!, had[1]!], mode)).toBeCloseTo(100 * withLevels[mode], 7);
        expect(engine.predictPlayed(deck(b), deck(a), [had[1]!, had[0]!], mode)).toBeCloseTo(100 - 100 * withLevels[mode], 7);
      }
    }
  });

  it("has figures of its own for Ranked and for Trophy Road", () => {
    const raw = parity.model as unknown as ModelFile;
    const [ranked, ladder, plain] = ([{ group: "ranked" }, { group: "ladder" }, {}] as const).map((x) => createEngine({ ...sampleEngineData, model: raw, ...x }));
    const { deck } = ranked!.metaDecks[0]!;
    expect(ranked!.metrics(deck).winRate).not.toBeCloseTo(ladder!.metrics(deck).winRate, 3);
    expect(plain!.metrics(deck)).toEqual(ladder!.metrics(deck));
    // What was made for one mode does not change again.
    const once = forGroup(raw, "ranked");
    expect(forGroup(once, "ranked")).toEqual(once);
    // A model from before the highest leagues were apart treats them as the rest of Ranked.
    const { ranked: rest, ladder: road } = raw.modes!;
    expect(forGroup({ ...raw, modes: { ranked: rest, ladder: road } }, "top")).toEqual(once);
    expect(forGroup(raw, "top")).not.toEqual(once);
    // A model from before this existed is the same everywhere.
    expect(forGroup(sampleEngineData.model, "ranked")).toEqual(forGroup(sampleEngineData.model, "ladder"));
  });

  it("does the same for teams, one by one and all at once", () => {
    const raw = parity.model as unknown as ModelFile;
    const file = forGroup(raw, "ladder");
    const deck = (cards: number[][]): Deck => ({ cards: cards.map(([id]) => id!), forms: Object.fromEntries(cards.flatMap(([id, flag]) => formsFromFlag(flag).map((form) => [id, form]))) });
    const teams = parity.teams.map(({ a, b, chance }) => ({ a: [deck(a[0]!), deck(a[1]!)] as const, b: [deck(b[0]!), deck(b[1]!)] as const, chance }));
    const engine = createEngine({ ...sampleEngineData, model: raw });
    for (const { a, b, chance } of teams) {
      expect(Math.abs(predictTeams(file, a, b) - chance)).toBeLessThan(1e-9);
      expect(predictTeams(file, a, b) + predictTeams(file, b, a)).toBeCloseTo(1, 12);
      const score = engine.teams([b]);
      expect(score.chance(score.lead(a[0]), score.lead(a[1]))).toBeCloseTo(100 * chance, 7);
    }
    const all = engine.teams(teams.map((t) => t.b));
    const [x, y] = teams[0]!.a;
    const mean = teams.reduce((n, t) => n + predictTeams(file, [x, y], t.b), 0) / teams.length;
    expect(all.chance(all.lead(x), all.lead(y))).toBeCloseTo(100 * mean, 7);
  });

  it.each(["ranked", "ladder", "top"] as const)("scores the whole field at once exactly like one deck at a time (%s)", (group) => {
    const file = forGroup(parity.model as unknown as ModelFile, group);
    const deck = (cards: number[][]): Deck => ({ cards: cards.map(([id]) => id!), forms: Object.fromEntries(cards.flatMap(([id, flag]) => formsFromFlag(flag).map((form) => [id, form]))) });
    const field = parity.battles.map(({ b }) => ({ deck: deck(b), meta: { name: "x", cards: [], games: 1, wins: 0 } }));
    const score = compileField(file, field);
    const outline = compileOutline(file, field);
    for (const { a } of parity.battles) {
      const mine = deck(a);
      const { each, mean, deviation } = score(mine);
      // Who plays the deck now says nothing about the player who takes it over, so that counts for the opponents only.
      each.forEach((chance, i) => expect(chance).toBeCloseTo(predict(file, mine, field[i]!.deck, -copiedEdge(file, mine)), 10));
      expect(outline(mine).mean).toBeCloseTo(mean, 10);
      expect(outline(mine).deviation).toBeCloseTo(deviation, 10);
    }
  });

  it("knows which decks people copy on Trophy Road, and nowhere else", () => {
    const raw = parity.model as unknown as ModelFile;
    const [key, edge] = Object.entries(raw.modes!.ladder.decks!)[0]!;
    const deck: Deck = { cards: key.split(",").map(Number).reverse(), forms: {} };
    expect(copiedEdge(forGroup(raw, "ladder"), deck)).toBe(edge);
    for (const group of ["ranked", "top"] as const) expect(copiedEdge(forGroup(raw, group), deck)).toBe(0);
    // The same deck has the same figure on every screen, copied or not.
    const engine = createEngine({ ...sampleEngineData, model: { ...raw, sample: false, trainedTo: "2026-12-20T00:00:00Z" } });
    for (const rival of engine.field.slice(0, 5)) {
      const [figure] = engine.versus(deck, [rival.deck]);
      expect(figure).toBeCloseTo(engine.matchups(deck).find((m) => m.deck === rival.deck)!.winRate, 8);
    }
  });

  it("only accepts a complete model that was tested", () => {
    expect(readModel(model)).toEqual(model);
    for (const bad of [
      null, {}, { ...model, sample: true }, { ...model, evaluation: null }, { ...model, trainedTo: undefined }, { ...model, members: [] },
      { ...model, members: [{ name: "x", share: 1, cards: { 1: "2" } }] }, { ...model, support: {} },
      { ...model, members: model.members.map((m) => ({ ...m, ranked: { cards: { 1: null } } })) }, { ...model, modes: { ranked: { scale: 1, level: 0 } } },
      { ...model, modes: { ranked: { scale: -1, level: 0 }, ladder: { scale: 1, level: 0 } } }, { ...model, cardLevels: [1] }, { ...model, special: { "1-2": "3" } },
      { ...model, modes: { ranked: { scale: 1, level: 0 }, ladder: { scale: 1, level: 0, decks: { "1,2": null } } } },
      ...[{ scale: 1 }, { scale: 1, matchups: -1, level: 0 }, { scale: 1, cards: { 1: "2" }, level: 0 }].map((top) => ({ ...model, modes: { ranked: { scale: 1, level: 0 }, ladder: { scale: 1, level: 0 }, top } })),
    ])
      expect(readModel(bad)).toBeNull();
    const more = {
      ...model, members: model.members.map((m) => ({ ...m, ranked: { cards: { 26000000: 0.1 } } })), cardLevels: { 26000000: -0.01 }, special: { "26000000-26000001": 0.1 },
      modes: { ranked: { scale: 0.7, matchups: 0.7, level: 0.5 }, ladder: { scale: 1, level: 0, decks: { "1,2,3,4,5,6,7,8": -0.3 } }, top: { scale: 0.3, matchups: 1, cards: { 26000000: -0.05 }, versus: { "26000000-26000001": 0.1 }, level: 0.5 } },
      evaluation: { ...evaluation, withLevels: { accuracy: 0.6, logLoss: 0.66, modes: evaluation.modes }, levels: { reliable: true, games: 900, needed: 500, trained: 0.4, trainedError: 0.01, tested: 0.5, testedError: 0.02, cards: { used: true, returned: 0.9, error: 0.1 } } },
    };
    expect(readModel(more)).toEqual(more);
    expect(readTraining(training)).toEqual(training);
    expect(readTraining({ ...training, evaluation: null, reason: "not-enough-data" })).not.toBeNull();
    for (const bad of [null, { ...training, reason: "because" }, { ...training, evaluation: {} }]) expect(readTraining(bad)).toBeNull();
  });

  it("is used only when it is there, and data stored before it existed still opens", () => {
    const older = { ...live(), model: undefined, training: undefined };
    expect(readLive(JSON.parse(JSON.stringify(older)))).toMatchObject({ model: null, training: null });
    expect([live(), live({ model: null }), live({ stats: null })].map((l) => appFor(l).predictions)).toEqual(["model", "estimate", "sample"]);
    // A tested model stands on its own: results of the exact deck are not mixed in.
    const { engine } = appFor(live());
    const m = engine.metrics(engine.metaDecks[0]!.deck);
    expect(m.exactGames).toBeGreaterThan(0);
    expect(m.winRate).toBe(m.cardsWinRate);
  });

  it("tells the AI where the figures come from", () => {
    const app = appFor(live());
    expect(sourceNote(app)).toContain("56.0% of the time");
    expect(deckLine(app, "x", app.engine.metaDecks[0]!.deck)).not.toContain("by its cards alone");
  });
});

describe("predicted against real", () => {
  const app = appFor(live());
  const battle = sampleBattles.find((b) => b.type === "pathOfLegend" && b.team[0]!.crowns !== b.opponent[0]!.crowns)!;
  const turned = { ...battle, team: battle.opponent, opponent: battle.team };
  it("mirrors when the sides change", () => {
    const [one, two] = [foresee(app, battle)!, foresee(app, turned)!];
    expect(one.chance + two.chance).toBeCloseTo(100, 9);
    expect(one.right).toBe(two.right);
    expect(one.right).toBe(one.chance > 50 === battle.team[0]!.crowns > battle.opponent[0]!.crowns);
  });
  it("knows the mode of the battle and the levels of both players, when the model does", () => {
    const [mine, theirs] = [battle.team[0]!, battle.opponent[0]!];
    const higher = { ...battle, team: [{ ...mine, cards: mine.cards.map((c) => ({ ...c, level: c.maxLevel })) }], opponent: [{ ...theirs, cards: theirs.cards.map((c) => ({ ...c, level: c.maxLevel - 2 })) }] };
    const equal = foresee(app, higher)!.chance;
    expect(equal).toBe(foresee(app, battle)!.chance);
    const modes = { ranked: { scale: 1, level: 0.5 }, ladder: { scale: 1, level: 0 } };
    const knowing = appFor(live({ model: { ...model, levelWeight: 0.4, modes } }));
    const odds = (p: number) => Math.log(p / (100 - p));
    // The league says which part of Ranked it was.
    const parts = appFor(live({ model: { ...model, levelWeight: 0.4, modes: { ...modes, top: { scale: 1, level: 1 } } } }));
    for (const [leagueNumber, worth] of [[5, 0.9], [6, 1.4]] as const)
      expect(odds(foresee(parts, { ...higher, leagueNumber })!.chance) - odds(equal)).toBeCloseTo(2 * worth, 9);
    // Two levels more on every card.
    expect(odds(foresee(knowing, higher)!.chance) - odds(equal)).toBeCloseTo(2 * 0.9, 9);
    expect(odds(foresee(knowing, { ...higher, type: "PvP" })!.chance) - odds(equal)).toBeCloseTo(2 * 0.4, 9);
  });
  it("only counts battles from after the training as a test", () => {
    const at = (battleTime: string) => foresee(app, { ...battle, battleTime })!.fair;
    expect([at("20261219T235959.000Z"), at("20261220T000001.000Z")]).toEqual([false, true]);
    // The early estimate uses every collected battle.
    expect(foresee(appFor(live({ model: null })), battle)!.fair).toBe(false);
  });
  it("stays silent where it knows nothing", () => {
    expect(foresee(appFor(live({ stats: null })), battle)).toBeNull();
    for (const bad of [
      { ...battle, type: "trail" }, { ...battle, team: [...battle.team, ...battle.team] },
      { ...battle, team: [{ ...battle.team[0]!, cards: battle.team[0]!.cards.slice(1) }] },
    ])
      expect(foresee(app, bad)).toBeNull();
    expect(foresee(app, { ...battle, team: [{ ...battle.team[0]!, crowns: 1 }], opponent: [{ ...battle.opponent[0]!, crowns: 1 }] })!.right).toBeNull();
  });
});
