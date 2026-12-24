import { expect } from "vitest";
import {
  createSearch, preference, type CardId, type Deck, type DeckMetrics, type PriorityKey, type Suggestion, type Priorities,
} from "../src/engine/index.ts";
import { slotsAreValid } from "./collections.ts";
import { broken, collection, engine, ids, search } from "./helpers.ts";

export const HOG = ids("Hog Rider, Musketeer, Ice Golem, Ice Spirit, Skeletons, Cannon, Fireball, The Log");
export const free = (cards: readonly CardId[]): Deck => engine.arrange(cards)!;
export const known = engine.metaDecks.map((d) => d.deck);

/** Every deck a tool gives must follow all rules. */
export function follows(deck: Deck, excluded: readonly CardId[] = []) {
  expect(broken(deck, { collection, excluded: new Set(excluded) })).toEqual([]);
  expect(slotsAreValid(deck)).toBe(true);
}

/** Which way each figure should go; balance is about the distance to 50. */
const good: Record<PriorityKey, (m: DeckMetrics) => number> = {
  elixir: (m) => -m.averageElixir,
  cycle: (m) => -m.cycle,
  consistency: (m) => m.consistency,
  confidence: (m) => m.confidence,
  attackDefence: (m) => -Math.abs(m.attackDefence - 50),
  f2p: (m) => m.f2p,
};
function decksFor(priorities: Priorities): Suggestion[] {
  const s = createSearch(engine, { collection, priorities });
  const finished = s.finish(ids("Hog Rider, Musketeer"));
  const decks = [...s.recommend().decks, ...("failure" in finished ? [] : finished.decks), ...s.counter(known.slice(0, 1))];
  for (const d of decks) {
    follows(d.deck);
    expect(d.metrics).toEqual(engine.metrics(d.deck, collection));
  }
  return decks;
}
let plain: Suggestion[] | null = null;

/** Split over several test files, so the parts run next to each other. */
export function movesTheRightWay(key: PriorityKey) {
  plain ??= decksFor({});
  const average = (decks: Suggestion[]) => decks.reduce((n, d) => n + good[key](d.metrics), 0) / decks.length;
  const [none, medium, high] = [plain, decksFor({ [key]: "medium" }), decksFor({ [key]: "high" })].map(average) as [number, number, number];
  expect(high).toBeGreaterThan(none);
  expect(high).toBeGreaterThanOrEqual(medium - 0.15 * (high - none));
  // From a fixed list the choice can only move towards the wish.
  const options = search.swaps(free(HOG)).map((s) => s.built);
  const chosen = (["none", "low", "medium", "high"] as const).map((p) => {
    const value = (m: DeckMetrics) => m.score + preference(m, { [key]: p });
    return options.reduce((a, b) => (value(b.metrics) > value(a.metrics) ? b : a));
  });
  chosen.slice(1).forEach((d, i) => expect(good[key](d.metrics)).toBeGreaterThanOrEqual(good[key](chosen[i]!.metrics) - 1e-9));
}
