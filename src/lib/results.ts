import { DECK_SIZE, formsFromFlag, gameLevel, groupOf, type CardId, type Deck, type Form, type GameMode } from "../engine/index.ts";
import type { App } from "./app.ts";
import { readTime } from "./format.ts";
import type { ApiBattle, ApiBattleSide } from "./sample.ts";

const FORMS: readonly (Form | null)[] = [null, "evolution", "hero"];
interface PlayedSide {
  crowns: number;
  /** Card, level, and the place of its form in FORMS. */
  cards: [CardId, number, number][];
}
/** One battle of the player as this device keeps it. It does not say who the opponent was. */
export interface Played {
  /** As the game writes it. A player has one battle at a time, so this tells battles apart. */
  time: string;
  mode: GameMode;
  /** 0 on Trophy Road. */
  league: number;
  mine: PlayedSide;
  theirs: PlayedSide;
}

/** Months of battles for most players, and less than 300 kB. */
export const MOST_KEPT = 1000;

const isWhole = (cards: readonly { id: CardId }[]) => cards.length === DECK_SIZE && new Set(cards.map((c) => c.id)).size === DECK_SIZE;
const side = ({ crowns, cards }: ApiBattleSide): PlayedSide => ({
  crowns,
  cards: cards.map((c) => [c.id, gameLevel(c.level, c.maxLevel), Math.max(0, FORMS.indexOf(formsFromFlag(c.evolutionLevel)[0] ?? null))]),
});
/** null for everything but a normal battle in Ranked or on Trophy Road, the only ones the predictions are about. */
export function toPlayed({ type, battleTime, leagueNumber, team, opponent }: ApiBattle): Played | null {
  const [mine, theirs] = [team[0], opponent[0]];
  if ((type !== "pathOfLegend" && type !== "PvP") || !mine || !theirs || team.length !== 1 || opponent.length !== 1 || !isWhole(mine.cards) || !isWhole(theirs.cards)) return null;
  const ranked = type === "pathOfLegend";
  return { time: battleTime, mode: ranked ? "ranked" : "ladder", league: ranked ? (leagueNumber ?? 0) : 0, mine: side(mine), theirs: side(theirs) };
}

/** What was kept with the battles the game shows now, newest first. */
export function remember(kept: readonly Played[], battles: readonly ApiBattle[]): Played[] {
  const all = new Map(kept.map((b) => [b.time, b]));
  for (const b of battles.flatMap((x) => toPlayed(x) ?? [])) all.set(b.time, b);
  return [...all.values()].sort((a, b) => (a.time < b.time ? 1 : -1)).slice(0, MOST_KEPT);
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const isSide = (x: unknown): x is PlayedSide =>
  isObject(x) &&
  Number.isInteger(x.crowns) &&
  Array.isArray(x.cards) &&
  x.cards.every((c) => Array.isArray(c) && c.length === 3 && c.every(Number.isInteger) && c[2] in FORMS) &&
  isWhole(x.cards.map(([id]) => ({ id })));
/** Leaves out what is damaged, so an old or broken file never makes a screen fail. */
export const readPlayed = (x: unknown): Played[] =>
  Array.isArray(x)
    ? x.filter(
        (b): b is Played =>
          isObject(b) && typeof b.time === "string" && !Number.isNaN(readTime(b.time).getTime()) && (b.mode === "ranked" || b.mode === "ladder") && Number.isInteger(b.league) && isSide(b.mine) && isSide(b.theirs),
      )
    : [];

export const deckOf = ({ cards }: PlayedSide): Deck => ({
  cards: cards.map(([id]) => id),
  forms: Object.fromEntries(cards.flatMap(([id, , form]) => (FORMS[form] ? [[id, FORMS[form]]] : []))),
});
/** Worked out once per battle: with a thousand battles it would be felt on every visit. */
const chances = new WeakMap<App["engine"], WeakMap<Played, number>>();
/** Predicted chance (0-100) that the player wins, with the decks and card levels as they were. */
export function chanceOf({ engine }: Pick<App, "engine">, battle: Played): number {
  const known = chances.get(engine) ?? new WeakMap<Played, number>();
  chances.set(engine, known);
  let chance = known.get(battle);
  if (chance === undefined) {
    const { mode, league, mine, theirs } = battle;
    const levels = ({ cards }: PlayedSide) => new Map(cards.map(([id, level]) => [id, level]));
    chance = engine.predictPlayed(deckOf(mine), deckOf(theirs), [levels(mine), levels(theirs)], groupOf(mode, league || null));
    known.set(battle, chance);
  }
  return chance;
}

export interface Tally {
  /** Battles with a winner. */
  games: number;
  wins: number;
  /** How many wins the predictions would give; null without a tested model. */
  expected: number | null;
  /** 1 when the player won clearly more than expected, -1 for clearly less, 0 when it can be luck. */
  clear: -1 | 0 | 1;
}
export interface Review extends Tally {
  drawn: number;
  /** The oldest battle that counts. */
  since: Date;
  /** The player's own decks, the one played most first. Expected includes how well the player does on average. */
  decks: (Tally & { deck: Deck })[];
  /** Opponents by win condition, the one met most first. Expected includes the average as well. */
  against: (Tally & { card: CardId })[];
}

/** This many times the usual luck before a difference counts. */
const CLEAR = 2.5;
const logistic = (x: number) => 1 / (1 + Math.exp(-x));
interface Fought {
  battle: Played;
  won: boolean;
  /** Log-odds of a win, or null without a tested model. */
  lead: number | null;
}
function tally(fought: readonly Fought[], extra = 0): Tally {
  const wins = fought.filter((f) => f.won).length;
  const chances = fought.flatMap((f) => (f.lead === null ? [] : [logistic(f.lead + extra)]));
  if (chances.length < fought.length) return { games: fought.length, wins, expected: null, clear: 0 };
  const expected = chances.reduce((n, p) => n + p, 0);
  const luck = Math.sqrt(chances.reduce((n, p) => n + p * (1 - p), 0));
  const off = wins - expected;
  return { games: fought.length, wins, expected, clear: Math.abs(off) < CLEAR * luck ? 0 : off > 0 ? 1 : -1 };
}
/** How much better the player does than decks and levels explain, in log-odds. Held back a little, so a few battles never make it extreme. */
function skill(fought: readonly Fought[]): number {
  let extra = 0;
  for (let i = 0; i < 20; i++) {
    let [slope, curve] = [-extra, 1];
    for (const { lead, won } of fought) {
      const p = logistic((lead ?? 0) + extra);
      slope += (won ? 1 : 0) - p;
      curve += p * (1 - p);
    }
    extra += slope / curve;
  }
  return extra;
}

/** The player's own battles with exactly these cards, in any mode. */
export function recordWith(battles: readonly Played[], { cards }: Deck): { games: number; wins: number } {
  const same = battles.filter((b) => b.mine.crowns !== b.theirs.crowns && b.mine.cards.every(([id]) => cards.includes(id)));
  return { games: same.length, wins: same.filter((b) => b.mine.crowns > b.theirs.crowns).length };
}

const most = (a: Tally, b: Tally) => b.games - a.games;
function grouped<K>(fought: readonly Fought[], keys: (f: Fought) => readonly K[]): Map<K, Fought[]> {
  const groups = new Map<K, Fought[]>();
  for (const f of fought) for (const key of keys(f)) groups.set(key, [...(groups.get(key) ?? []), f]);
  return groups;
}
/** How the player really did, next to what the decks and levels of both sides say. null when no battle had a winner. */
export function review(app: Pick<App, "engine" | "predictions">, battles: readonly Played[]): Review | null {
  const decided = battles.filter((b) => b.mine.crowns !== b.theirs.crowns);
  if (!decided.length) return null;
  const fought = decided.map((battle): Fought => {
    const chance = app.predictions === "model" ? chanceOf(app, battle) / 100 : null;
    return { battle, won: battle.mine.crowns > battle.theirs.crowns, lead: chance === null ? null : Math.log(chance / (1 - chance)) };
  });
  const extra = skill(fought);
  const same = ({ battle }: Fought) => [deckOf(battle.mine).cards.toSorted((a, b) => a - b).join()];
  const winConditions = ({ battle }: Fought) => deckOf(battle.theirs).cards.filter((id) => app.engine.catalog.get(id)?.roles.includes("win-condition"));
  return {
    ...tally(fought),
    drawn: battles.length - decided.length,
    since: new Date(Math.min(...battles.map((b) => readTime(b.time).getTime()))),
    // The newest battle with a deck tells which forms are used now.
    decks: [...grouped(fought, same).values()].map((g) => ({ ...tally(g, extra), deck: deckOf(g[0]!.battle.mine) })).sort(most),
    against: [...grouped(fought, winConditions)].map(([card, g]) => ({ ...tally(g, extra), card })).sort(most),
  };
}
