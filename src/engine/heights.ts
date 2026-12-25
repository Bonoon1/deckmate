import type { DeckStat, GameMode, StatsFile } from "./baseline.ts";
import type { CardId, Group } from "./types.ts";

/**
 * Decks differ by height: how many trophies someone has on Trophy Road, or which
 * league they are in when they play Ranked. A deck is therefore judged against
 * what is played around the player, not against what the top plays.
 */
export interface Height {
  /** Ranked league 1-7; null on Trophy Road. */
  league: number | null;
  /** Trophies, or the rating in the highest Ranked league. The leagues below it have no rating. */
  from: number;
  /** Not included; null for the highest. */
  to: number | null;
}
export interface HeightStats extends Height {
  /** Played decks, two per battle. */
  games: number;
  /** The average card level of those decks. Missing in statistics from before 2026-12-25. */
  level?: number;
  decks: DeckStat[];
  /**
   * Everyone there who plays another deck than those: how many people, each counted once
   * a day, and an even sample of their decks. Missing in statistics from before 2026-12-25.
   */
  others?: { players: number; decks: Pick<DeckStat, "cards" | "forms">[] };
  /** [card, how many people play it there], counted like those people. Missing in statistics from before 2026-12-26. */
  cards?: [CardId, number][];
}
/** Where a player stands in one mode. */
export interface Place {
  mode: GameMode;
  league: number | null;
  /** Trophies on Trophy Road, otherwise the Ranked rating (0 below the highest league). */
  rating: number;
}

/** Source: game-modes.md in https://github.com/jthingelstad/cr-agent-api-docs, checked 2026-12-23. */
export const LEAGUES = ["Master I", "Master II", "Master III", "Champion", "Grand Champion", "Royal Champion", "Ultimate Champion"] as const;
const TOP_LEAGUE = LEAGUES.length;
/** From this league on a Ranked battle counts as the highest group. Must match TOP_LEAGUES in scripts/train/train.py. */
const TOP_LEAGUES = 6;
export const groupOf = (mode: GameMode, league: number | null | undefined): Group => (mode === "ladder" ? "ladder" : (league ?? 1) >= TOP_LEAGUES ? "top" : "ranked");

/** The game shows leagues by name, but players count them. */
export const leagueName = (league: number): string => `League ${league}${LEAGUES[league - 1] ? ` (${LEAGUES[league - 1]})` : ""}`;

/** From this many played decks, how popular each deck is says enough. */
export const ENOUGH_GAMES = 1000;

export interface Opponents {
  decks: DeckStat[];
  /** The sample of all other decks there, each standing for as many people as it should. Empty when that was not collected. */
  others: DeckStat[];
  /** Played decks behind them. */
  games: number;
  /** The heights they come from, in words. */
  range: string;
  /** The player's own height in words, and how many played decks were collected there. */
  own: string;
  ownGames: number;
  /** Whether the player's own height alone had enough. */
  exact: boolean;
  /** The average card level there; null when that was not counted. */
  level: number | null;
  /** 0-1: the share of the people there who play each card; null when that was not counted. */
  met: ReadonlyMap<CardId, number> | null;
}

const whole = (n: number) => n.toLocaleString("en-US");
function between({ from, to }: Pick<Height, "from" | "to">, unit: string): string {
  if (to === null) return from ? `${whole(from)}${unit} and up` : `any number of${unit}`;
  return from ? `${whole(from)} to ${whole(to)}${unit}` : `below ${whole(to)}${unit}`;
}

/** The part from one height up to and including another. */
export function rangeName(low: Height, high: Height = low): string {
  if (low.league === null) return between({ from: low.from, to: high.to }, " trophies");
  if (low.league !== high.league) return `${leagueName(low.league)} to ${leagueName(high.league!)}`;
  const name = leagueName(low.league);
  return low.league < TOP_LEAGUE || (!low.from && high.to === null) ? name : `${name}, rating ${between({ from: low.from, to: high.to }, "")}`;
}

export const placeName = ({ mode, league, rating }: Place): string =>
  mode === "ladder" ? `${whole(rating)} trophies` : `${leagueName(league ?? 1)}${rating ? `, rating ${whole(rating)}` : ""}`;

/** How far a height is from a player; 0 is the player's own. A league counts for more than any rating. */
function distance(height: Height, place: Place): number {
  const leagues = Math.abs((height.league ?? 0) - (place.league ?? 0));
  if (leagues) return leagues * 100_000 + (height.league! > place.league! ? height.from : 0);
  if (place.rating < height.from) return height.from - place.rating;
  return height.to !== null && place.rating >= height.to ? place.rating - height.to + 1 : 0;
}

export const isAt = (height: Height, place: Place) => distance(height, place) === 0;

/**
 * How popular a deck is. A battle log holds up to thirty games of one person, so
 * people say more than games: measured on 2026-12-24, they told clearly better
 * what was played the next day.
 */
export const popularity = ({ players, games }: Pick<DeckStat, "players" | "games">): number => players ?? games;

/** Adds up the same decks from several heights, most popular first. */
export function addDecks(lists: readonly (readonly DeckStat[])[]): DeckStat[] {
  const all = new Map<string, DeckStat>();
  for (const deck of lists.flat()) {
    const key = deck.cards.toSorted((a, b) => a - b).join();
    const known = all.get(key);
    all.set(key, known ? { ...known, ...sumOf(known, deck) } : deck);
  }
  return [...all.values()].sort((a, b) => popularity(b) - popularity(a) || b.games - a.games);
}
function sumOf(a: DeckStat, b: DeckStat): Pick<DeckStat, "games" | "wins" | "players"> {
  const counted = a.players !== undefined && b.players !== undefined;
  return { games: a.games + b.games, wins: a.wins + b.wins, ...(counted ? { players: a.players! + b.players! } : {}) };
}

const nearestFirst = (heights: readonly HeightStats[], place: Place) => heights.toSorted((a, b) => distance(a, place) - distance(b, place));

/** The sampled decks of a height, each standing for as many people as it should. Nobody counted their games. */
const sampled = ({ others }: HeightStats): DeckStat[] =>
  others?.decks.map((deck) => ({ ...deck, games: 0, wins: 0, players: others.players / others.decks.length })) ?? [];

/** What is played at each height of a mode, the height nearest to the player first. */
export const decksByHeight = (stats: StatsFile, place: Place): DeckStat[][] =>
  nearestFirst(stats.modes[place.mode].heights ?? [], place).map((h) => [...h.decks, ...sampled(h)]);

/** How often each card is met at these heights, or null when one of them did not count it. */
function cardsMet(heights: readonly HeightStats[]): Map<CardId, number> | null {
  if (!heights.every((h) => h.cards && h.others)) return null;
  const people = heights.reduce((n, h) => n + h.others!.players + h.decks.reduce((m, d) => m + (d.players ?? 0), 0), 0);
  const met = new Map<CardId, number>();
  for (const [card, n] of heights.flatMap((h) => h.cards!)) met.set(card, (met.get(card) ?? 0) + n / people);
  return met;
}

/**
 * The decks a player meets. When too little was collected at the player's own
 * height, the nearest heights join until there is enough, and the result says so.
 */
export function opponentsFor(stats: StatsFile, place: Place): Opponents | null {
  const { battles, decks, heights = [] } = stats.modes[place.mode];
  if (!decks.length) return null;
  const own = heights.find((h) => isAt(h, place));
  const used: HeightStats[] = [];
  for (const height of nearestFirst(heights, place)) {
    if (used.reduce((n, h) => n + h.games, 0) >= ENOUGH_GAMES) break;
    used.push(height);
  }
  const found = { own: own ? rangeName(own) : placeName(place), ownGames: own?.games ?? 0 };
  const merged = addDecks(used.map((h) => h.decks));
  // Statistics from before heights were counted, or hardly any battles with a known height.
  if (!merged.length) return { ...found, decks, others: [], games: 2 * battles, range: "every height", exact: false, level: null, met: null };
  used.sort((a, b) => (a.league ?? 0) - (b.league ?? 0) || a.from - b.from);
  const games = used.reduce((n, h) => n + h.games, 0);
  const level = used.every((h) => h.level !== undefined) ? used.reduce((n, h) => n + h.level! * h.games, 0) / games : null;
  // Without the others at every one of these heights, the popular decks of some would count for too little.
  const others = used.every((h) => h.others) ? used.flatMap(sampled) : [];
  return { ...found, decks: merged, others, games, range: rangeName(used[0]!, used.at(-1)), exact: used.length === 1 && used[0] === own && games >= ENOUGH_GAMES, level, met: cardsMet(used) };
}
