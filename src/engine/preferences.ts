import type { DeckMetrics } from "./types.ts";

export const PRIORITIES = ["none", "low", "medium", "high"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_KEYS = ["elixir", "cycle", "consistency", "confidence", "attackDefence", "f2p"] as const;
export type PriorityKey = (typeof PRIORITY_KEYS)[number];
/** What a player finds important; anything left out counts as none. */
export type Priorities = Readonly<Partial<Record<PriorityKey, Priority>>>;

/** Score points a deck gains for being one step better in a figure. */
const WEIGHT: Record<Priority, number> = { none: 0, low: 0.75, medium: 1.5, high: 3 };
/** Every figure in steps of about the usual difference between two good decks; higher is better. */
const STEPS: Record<PriorityKey, (m: DeckMetrics) => number> = {
  elixir: (m) => -m.averageElixir / 0.4,
  cycle: (m) => -m.cycle / 1.5,
  consistency: (m) => m.consistency / 8,
  confidence: (m) => m.confidence / 8,
  attackDefence: (m) => -Math.abs(m.attackDefence - 50) / 5,
  f2p: (m) => m.f2p / 6,
};

/** What a figure in STEPS can be at most: elixir is never below 0, and the rest runs from 0 to 100. */
const MOST: Record<PriorityKey, number> = { elixir: 0, cycle: 0, consistency: 100 / 8, confidence: 100 / 8, attackDefence: 0, f2p: 100 / 6 };
/** No deck gets more points than this from `preference`. */
export const mostPreference = (priorities: Priorities = {}): number =>
  PRIORITY_KEYS.reduce((n, key) => n + WEIGHT[priorities[key] ?? "none"] * MOST[key], 0);

/**
 * Extra points for ordering decks by what the player wants. The figures and the
 * score on a deck stay what they are; only the choice between decks shifts.
 */
export function preference(metrics: DeckMetrics, priorities: Priorities = {}): number {
  let points = 0;
  for (const key of PRIORITY_KEYS) {
    const weight = WEIGHT[priorities[key] ?? "none"];
    if (weight) points += weight * STEPS[key](metrics);
  }
  return points;
}
