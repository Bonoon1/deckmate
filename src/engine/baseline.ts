import { pairKey } from "./model.ts";
import type { Catalog } from "./levels.ts";
import { addDecks, type HeightStats, type Place } from "./heights.ts";
import type { CardId, Deck, Form, MetaDeck, ModelFile, Weights } from "./types.ts";

export const GAME_MODES = ["ranked", "ladder"] as const;
export type GameMode = (typeof GAME_MODES)[number];

export interface DeckStat {
  /** In slot order, as it was played most often. */
  cards: CardId[];
  forms: Record<string, Form>;
  games: number;
  wins: number;
  /** How many people played it, each counted once a day. Missing in statistics from before 2026-12-25. */
  players?: number;
}
export interface PeriodStats {
  days: number;
  battles: number;
  /** [card, times played, times won] */
  cards: [CardId, number, number][];
}
export interface ModeStats {
  battles: number;
  from: string | null;
  to: string | null;
  /** Only the periods that collecting already covers. */
  periods: PeriodStats[];
  decks: DeckStat[];
  /** The same per height, from low to high. Missing in files from before 2026-12-23. */
  heights?: HeightStats[];
}
/** 2v2 apart from the rest, because it has rules of its own. */
export interface DuoStats {
  /** All collected 2v2 battles with a winner. */
  battles: number;
  /** The teams come from the newest `days` days, which had this many battles. */
  days: number;
  recent: number;
  /** The one level every card had in those, or null when levels differed. */
  level: number | null;
  /** Teams as they were played. */
  teams: [Deck, Deck][];
  decks: DeckStat[];
}
/** Made by scripts/collect/collect.py from the collected battles. */
export interface StatsFile {
  formatVersion: 1;
  sample: boolean;
  updatedAt: string;
  collectingSince: string;
  modes: Record<GameMode, ModeStats>;
  /** Missing in files from before 2026-12-24. */
  duo?: DuoStats;
}

/** Below this many battles the card win rates say too little. */
export const MIN_ESTIMATE_BATTLES = 500;
/** Rare cards are pulled towards 50% as if they had this many extra games. */
const PRIOR_GAMES = 200;
/** From this many games a deck's own results weigh more than its card average. */
const DECK_PRIOR_GAMES = 100;

export const hasEstimate = (stats: StatsFile | null): stats is StatsFile =>
  !!stats && stats.modes.ranked.battles >= MIN_ESTIMATE_BATTLES && stats.modes.ranked.decks.length > 0;

/**
 * A simple stand-in until there is a trained model: a deck is as strong as the
 * average win rate of its cards, corrected by its own results when it has any. Uses Ranked only, where levels are nearly equal.
 */
export function baselineModel(stats: StatsFile): ModelFile {
  const { periods, decks } = stats.modes.ranked;
  const longest = periods.reduce<PeriodStats | null>((a, b) => (a && a.days > b.days ? a : b), null);
  const weights: Weights = {};
  const support = { cards: {} as Weights, pairs: {} as Weights };
  for (const [id, uses, wins] of longest?.cards ?? []) {
    const p = (wins + PRIOR_GAMES / 2) / (uses + PRIOR_GAMES);
    weights[id] = Math.log(p / (1 - p)) / 8;
    support.cards[id] = uses;
  }
  for (const { cards, games } of decks)
    cards.forEach((a, i) => {
      for (const b of cards.slice(i + 1)) {
        const key = pairKey(a, b);
        support.pairs[key] = (support.pairs[key] ?? 0) + games;
      }
    });
  return {
    formatVersion: 1,
    sample: stats.sample,
    version: `card-average-${stats.updatedAt}`,
    trainedAt: stats.updatedAt,
    members: [{ name: "card average", share: 1, cards: weights }],
    levelWeight: null,
    ratingWeight: null,
    deckPriorGames: DECK_PRIOR_GAMES,
    support,
    evaluation: null,
  };
}

/** Names a deck after its win conditions and, if needed, its costliest other card. */
export function autoName(cards: readonly CardId[], catalog: Catalog): string {
  const known = cards.flatMap((id) => catalog.get(id) ?? []);
  const wins = known.filter((c) => c.roles.includes("win-condition")).slice(0, 2);
  const others = known
    .filter((c) => c.type !== "spell" && !wins.includes(c))
    .sort((a, b) => (b.elixir ?? 0) - (a.elixir ?? 0) || a.id - b.id);
  const parts = [...wins, ...others].slice(0, 2).map((c) => c.name);
  return parts.length ? parts.join(" + ") : "Unknown deck";
}

export const withNames = (decks: readonly DeckStat[], catalog: Catalog): MetaDeck[] =>
  decks.map((d) => ({ ...d, name: autoName(d.cards, catalog) }));

/** Below this many trophies people still collect their first cards, and play the decks they started with. */
const BEGINNER_TROPHIES = 5000;
/** Whether that is behind a player. Ranked is only open to those who climbed far higher. */
export const pastBeginner = ({ mode, rating }: Place) => mode === "ranked" || rating >= BEGINNER_TROPHIES;

/**
 * Every deck that is popular in a mode or at one height, most popular first within those two groups.
 * Without `beginner`, decks that are popular among beginners only are left out: nobody else plays them.
 */
export function metaDecksFrom(stats: StatsFile, catalog: Catalog, beginner = true): MetaDeck[] {
  const key = (deck: DeckStat) => deck.cards.toSorted((a, b) => a - b).join();
  const modes = GAME_MODES.map((mode) => stats.modes[mode]);
  const heights = modes.flatMap((m) => m.heights ?? []);
  const isFirst = ({ league, to }: HeightStats) => league === null && to !== null && to <= BEGINNER_TROPHIES;
  const keysAt = (first: boolean) => new Set(heights.filter((h) => isFirst(h) === first).flatMap((h) => h.decks.map(key)));
  const [low, high] = [keysAt(true), keysAt(false)];
  const fits = (deck: DeckStat) => beginner || !low.has(key(deck)) || high.has(key(deck));
  const top = addDecks(modes.map((m) => m.decks));
  const listed = new Set(top.map(key));
  // The list of a mode counts every height already, so its decks are not added up again.
  const local = addDecks(heights.map((h) => h.decks)).filter((d) => !listed.has(key(d)));
  return withNames([...top, ...local].filter(fits), catalog);
}
