import { describe, expect, it } from "vitest";
import {
  brokenRules, buildCollection, createSearch, createTeams, DUO_LEVEL, onlyIn, openSlots, predictTeams, sharedCards, TEAM_SHARED_CARDS,
  type BuiltTeam, type Collection, type Search, type Side, type SlotRule, type Team, type TeamResult,
} from "../src/engine/index.ts";
import { appFor } from "../src/lib/app.ts";
import { findTeams, linkedDeck, measureTeam, partnerDeck, readPartner } from "../src/lib/duo.ts";
import { runJob } from "../src/lib/jobs.ts";
import { readStats, readTraining, type LiveData } from "../src/lib/live.ts";
import { DEFAULT_SETTINGS } from "../src/lib/settings.ts";
import { sampleBattles, sampleEngineData, samplePlayer, sampleStats } from "../src/lib/sample.ts";
import { randomCollections, slotsAreValid } from "./collections.ts";
import { engine, id, ids } from "./helpers.ts";

const { catalog } = engine;
const known = engine.metaDecks.map((d) => d.deck);
const rivals = sampleStats.duo!.teams;
const score = engine.teams(rivals);
const wins = (cards: readonly number[]) => cards.filter((c) => catalog.get(c)!.roles.includes("win-condition"));

/** Every rule for a team, checked from the cards alone and apart from the search. */
function follows({ decks, broken, winRate }: BuiltTeam, mine: Collection, theirs: Collection, open: [number, number] = [3, 3]) {
  ([[0, mine], [1, theirs]] as const).forEach(([side, owned]) => {
    const { deck } = decks[side];
    expect(engine.check(deck, { collection: owned })).toEqual([]);
    expect(slotsAreValid(deck, open[side])).toBe(true);
  });
  const [a, b] = [decks[0].deck.cards, decks[1].deck.cards];
  const both = a.filter((c) => b.includes(c));
  const any = (role: "building" | "big-spell") => [...a, ...b].some((c) => catalog.get(c)!.roles.includes(role));
  const wrong = [any("big-spell"), any("building"), both.length <= TEAM_SHARED_CARDS, !wins(both).length].filter((ok) => !ok).length;
  expect(broken).toHaveLength(wrong);
  const team: Team = [decks[0].deck, decks[1].deck];
  const mean = rivals.reduce((n, r) => n + predictTeams(engine.model, team, r), 0) / rivals.length;
  expect(winRate).toBeCloseTo(100 * mean, 6);
}
const teamsOf = (mine: { mine: Collection; slots: readonly SlotRule[] }, theirs: { mine: Collection; slots: readonly SlotRule[] }) =>
  createTeams(score, catalog, [mine, theirs].map((c) => createSearch(engine, { collection: c.mine, slots: c.slots })) as [Search, Search]);
const good = (result: TeamResult) => ("teams" in result ? result.teams : []);

describe("two decks that belong together", () => {
  it("keeps every rule for random collections, or says whose cards fall short", { timeout: 60_000 }, () => {
    const all = randomCollections().slice(0, 24);
    let made = 0;
    let clean = 0;
    for (let i = 0; i < all.length; i += 2) {
      const [mine, theirs] = [all[i]!, all[i + 1]!];
      const result = teamsOf(mine, theirs).find();
      if ("short" in result) {
        // Whoever falls short really cannot make a deck alone either.
        const c = [mine, theirs][result.short]!;
        expect(createSearch(engine, { collection: c.mine, slots: c.slots }).starts()).toEqual([]);
        continue;
      }
      made++;
      expect(result.teams.length).toBeGreaterThan(0);
      for (const team of result.teams) follows(team, mine.mine, theirs.mine, [mine.slots.length, theirs.slots.length]);
      if (!result.teams[0]!.broken.length) clean++;
    }
    expect(made).toBeGreaterThanOrEqual(8);
    // Only small collections cannot keep the team rules.
    expect(clean).toBeGreaterThanOrEqual(made - 2);
  });

  const everything: Collection = new Map([...catalog.values()].filter((c) => c.roles.length).map((c) => [c.id, { id: c.id, level: DUO_LEVEL, forms: c.forms }]));
  const both = { mine: everything, slots: openSlots() };

  it("is more than the best deck twice", { timeout: 60_000 }, () => {
    const teams = teamsOf(both, both);
    const best = createSearch(engine, { collection: everything }).starts().toSorted((a, b) => b.metrics.score - a.metrics.score)[0]!.deck;
    expect(teams.team(best, best).broken).toEqual(expect.arrayContaining(["shared-cards", "shared-win-condition"]));
    const found = good(teams.find());
    expect(found).toHaveLength(2);
    for (const team of found) {
      expect(team.broken).toEqual([]);
      expect(sharedCards(team.decks[0].deck.cards, team.decks[1].deck.cards)).toBeLessThanOrEqual(1);
    }
    // The second answer is not the first one the other way around.
    const [one, two] = found.map((t) => t.decks.map((d) => d.deck.cards)) as [number[][], number[][]];
    expect(sharedCards(one[0]!, two[1]!) + sharedCards(one[1]!, two[0]!)).toBeLessThanOrEqual(10);
    // The same question has the same answer.
    expect(good(teamsOf(both, both).find()).map((t) => t.winRate)).toEqual(found.map((t) => t.winRate));
  });

  it("leaves a deck that is kept alone, whoever has it", { timeout: 60_000 }, () => {
    const deck = known[0]!;
    for (const side of [0, 1] as Side[]) {
      const found = good(teamsOf(both, both).find({ side, deck }));
      expect(found.length).toBeGreaterThan(0);
      for (const team of found) {
        expect(team.decks[side].deck).toEqual(deck);
        expect(team.broken).toEqual([]);
        follows(team, everything, everything);
      }
    }
  });

  it("gives the same teams without skipping decks that cannot win, whatever the player finds important", { timeout: 60_000 }, () => {
    for (const priorities of [undefined, { consistency: "high", f2p: "medium", elixir: "low" }] as const) {
      const part = (n: number): Collection => new Map([...everything].filter((_, i) => i % n));
      const [one, two] = [part(3), part(4)];
      const search = (collection: Collection): Search => createSearch(engine, { collection, priorities });
      const slow = (side: Search): Search => ({ ...side, refine: (built, value) => side.refine(built, value, () => Infinity) });
      const found = createTeams(score, catalog, [search(one), search(two)]).find();
      expect(good(found).length).toBeGreaterThan(0);
      expect(found).toEqual(createTeams(score, catalog, [slow(search(one)), slow(search(two))]).find());
    }
  });

  it("tells what one deck brings and the other lacks", () => {
    const hog = ids("Hog Rider, Musketeer, Ice Golem, Ice Spirit, Skeletons, Cannon, Fireball, The Log");
    const pekka = ids("P.E.K.K.A, Battle Ram, Bandit, Royal Ghost, Magic Archer, Electro Wizard, Fireball, Zap");
    const only = Object.fromEntries(onlyIn(hog, pekka, catalog).map((x) => [x.role, x.cards]));
    expect(only.building).toEqual([id("Cannon")]);
    expect(only["big-spell"]).toBeUndefined();
    expect(onlyIn(pekka, hog, catalog).map((x) => x.role)).toContain("tank-killer");
    expect(brokenRules(hog, pekka, catalog)).toEqual([]);
    expect(brokenRules(hog, hog, catalog)).toEqual(["shared-cards", "shared-win-condition"]);
  });
});

describe("a partner in the app", { timeout: 60_000 }, () => {
  const live = (extra: Partial<LiveData> = {}): LiveData => ({
    fetchedAt: "2026-12-23T21:00:00Z", player: samplePlayer, battles: sampleBattles, cards: [...sampleEngineData.cards],
    stats: sampleStats, model: null, training: null, ...extra,
  });
  const other = { ...samplePlayer, tag: "#2PYLL", name: "Partner", cards: samplePlayer.cards.filter((_, i) => i % 5) };

  it("uses the cards of both, at one level", () => {
    const app = appFor(live());
    const result = good(findTeams(app, other, null)!);
    expect(result.length).toBeGreaterThan(0);
    const owned = [samplePlayer, other].map((p) => buildCollection(p.cards));
    for (const { decks } of result)
      decks.forEach(({ deck }, i) => {
        for (const card of deck.cards) expect(owned[i]!.has(card)).toBe(true);
        for (const [card, form] of Object.entries(deck.forms)) expect(owned[i]!.get(Number(card))!.forms).toContain(form);
      });
    // Someone with every card at level 1 is no worse off.
    const low = { ...other, cards: other.cards.map((c) => ({ ...c, level: 1 })) };
    expect(good(findTeams(app, low, null)!).map((t) => t.winRate)).toEqual(result.map((t) => t.winRate));
    // A saved team gets the same figures without knowing who the partner was.
    const [first] = result;
    expect(measureTeam(app, [first!.decks[0].deck, first!.decks[1].deck]).winRate).toBeCloseTo(first!.winRate!, 9);
  });

  it("never uses an excluded card, in either deck", () => {
    const free = good(findTeams(appFor(live()), other, null)!)[0]!;
    const excluded = free.decks.flatMap((d) => d.deck.cards.slice(0, 3));
    const app = appFor(live(), { ...DEFAULT_SETTINGS, excluded });
    const teams = good(findTeams(app, other, null)!);
    expect(teams.length).toBeGreaterThan(0);
    for (const card of teams.flatMap((t) => t.decks.flatMap((d) => d.deck.cards))) expect(excluded).not.toContain(card);
  });

  it("says so when there are no 2v2 battles, and still shows a saved team", () => {
    const { duo, ...older } = sampleStats;
    for (const stats of [older, { ...older, duo: { ...duo!, teams: [] } }, null]) {
      const app = appFor(live({ stats }));
      expect(runJob(app, { type: "duo", partner: other, kept: null })).toBe("no-battles");
      const team = runJob(app, { type: "team", decks: rivals[0]! }) as BuiltTeam;
      expect(team.winRate).toBeNull();
      expect(team.decks.map((d) => d.deck)).toEqual(rivals[0]);
    }
  });

  it("reads the deck of a partner and one from a link in their own forms", () => {
    const partner = readPartner(JSON.parse(JSON.stringify({ fetchedAt: "2026-12-23T21:00:00Z", player: other })))!;
    expect(partnerDeck(partner).cards).toEqual(samplePlayer.currentDeck.map((c) => c.id));
    const linked = linkedDeck(appFor(live()), other, known[1]!.cards);
    expect(linked.cards.toSorted()).toEqual(known[1]!.cards.toSorted());
    for (const bad of [null, {}, { fetchedAt: 1, player: other }, { fetchedAt: "x", player: { name: "x" } }]) expect(readPartner(bad)).toBeNull();
  });

  it("refuses damaged 2v2 data", () => {
    expect(readStats(sampleStats)).not.toBeNull();
    const { duo } = sampleStats;
    for (const bad of [null, {}, { ...duo, level: "11" }, { ...duo, teams: [[rivals[0]![0]]] }, { ...duo, teams: [[{ cards: [1], forms: {} }, rivals[0]![0]]] }, { ...duo, decks: [{}] }])
      expect(readStats({ ...sampleStats, duo: bad })).toBeNull();
    const report = { formatVersion: 1, checkedAt: "2026-12-23T21:00:00Z", battles: 1, needed: 2, live: false, reason: "not-enough-data", evaluation: null };
    const check = { battles: 3331, accuracy: 0.557, correction: { used: false, games: 1781, gain: 0.003, error: 0.001 }, rules: [{ rule: "building", effect: 0.1, error: 0.05, confirmed: false }], needed: 10000 };
    expect([undefined, null, check].map((duo) => readTraining({ ...report, duo }) !== null)).toEqual([true, true, true]);
    for (const bad of [{}, { ...check, rules: [{}] }, { ...check, correction: null }]) expect(readTraining({ ...report, duo: bad })).toBeNull();
  });
});
