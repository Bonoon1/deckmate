import { describe, expect, it } from "vitest";
import { deckLine, sourceNote } from "../src/chat/data.ts";
import { compileField, createEngine, formsFromFlag, predict, predictTeams, type Deck, type Form, type ModelFile, type TrainingReport } from "../src/engine/index.ts";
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
    const file = parity.model as unknown as ModelFile;
    for (const { a, b, chance } of parity.battles) {
      expect(Math.abs(predict(file, deck(a), deck(b)) - chance)).toBeLessThan(0.001);
      expect(predict(file, deck(a), deck(b)) + predict(file, deck(b), deck(a))).toBeCloseTo(1, 12);
    }
  });

  it("does the same for teams, one by one and all at once", () => {
    const file = parity.model as unknown as ModelFile;
    const deck = (cards: number[][]): Deck => ({ cards: cards.map(([id]) => id!), forms: Object.fromEntries(cards.flatMap(([id, flag]) => formsFromFlag(flag).map((form) => [id, form]))) });
    const teams = parity.teams.map(({ a, b, chance }) => ({ a: [deck(a[0]!), deck(a[1]!)] as const, b: [deck(b[0]!), deck(b[1]!)] as const, chance }));
    const engine = createEngine({ ...sampleEngineData, model: file });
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

  it("scores the whole field at once exactly like one deck at a time", () => {
    const file = parity.model as unknown as ModelFile;
    const plain = (cards: number[][]): Deck => ({ cards: cards.map(([id]) => id!), forms: {} });
    const field = parity.battles.map(({ b }) => ({ deck: plain(b), meta: { name: "x", cards: [], games: 1, wins: 0 } }));
    const score = compileField(file, field);
    for (const { a } of parity.battles)
      score(plain(a)).each.forEach((chance, i) => expect(chance).toBeCloseTo(predict(file, plain(a), field[i]!.deck), 10));
  });

  it("only accepts a complete model that was tested", () => {
    expect(readModel(model)).toEqual(model);
    for (const bad of [
      null, {}, { ...model, sample: true }, { ...model, evaluation: null }, { ...model, trainedTo: undefined }, { ...model, members: [] },
      { ...model, members: [{ name: "x", share: 1, cards: { 1: "2" } }] }, { ...model, support: {} },
    ])
      expect(readModel(bad)).toBeNull();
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
