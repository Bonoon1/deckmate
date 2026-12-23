import { DECK_SIZE, MAX_SHARED_CARDS, TEAM_SHARED_CARDS } from "../config/deck-rules.ts";
import { sharedCards, UNCERTAINTY_PENALTY, type TeamScore } from "./engine.ts";
import type { Catalog } from "./levels.ts";
import type { BuiltDeck, Search } from "./search.ts";
import type { CardId, Deck, Role, Team } from "./types.ts";
import { countRole } from "./validate.ts";

/** What a team of two decks should have. Rules of the app: battles have not proven yet that they help. */
export type TeamRule = "big-spell" | "building" | "shared-cards" | "shared-win-condition";
/** Roles that one of the two decks has to bring. */
const TEAM_ROLES = ["big-spell", "building"] as const;

/** Every team rule that is broken, and how far. */
function breaches(a: readonly CardId[], b: readonly CardId[], catalog: Catalog): Map<TeamRule, number> {
  const found = new Map<TeamRule, number>();
  for (const role of TEAM_ROLES) if (!countRole(a, role, catalog) && !countRole(b, role, catalog)) found.set(role, 1);
  const both = a.filter((id) => b.includes(id));
  if (both.length > TEAM_SHARED_CARDS) found.set("shared-cards", both.length - TEAM_SHARED_CARDS);
  const wins = countRole(both, "win-condition", catalog);
  if (wins) found.set("shared-win-condition", wins);
  return found;
}
export const brokenRules = (a: readonly CardId[], b: readonly CardId[], catalog: Catalog): TeamRule[] => [...breaches(a, b, catalog).keys()];

/** The roles worth telling a team about, most useful first. */
const TELLING: readonly Role[] = ["building", "big-spell", "small-spell", "splash", "flying", "tank", "tank-killer", "swarm"];
/** What one deck brings that the other does not have at all. */
export function onlyIn(one: readonly CardId[], other: readonly CardId[], catalog: Catalog): { role: Role; cards: CardId[] }[] {
  return TELLING.flatMap((role) => {
    const cards = one.filter((id) => catalog.get(id)?.roles.includes(role));
    return cards.length && !countRole(other, role, catalog) ? [{ role, cards }] : [];
  });
}

export interface BuiltTeam {
  decks: readonly [BuiltDeck, BuiltDeck];
  /** 0-100: the predicted chance to beat the teams people play now. null when there are no such teams to score against. */
  winRate: number | null;
  broken: TeamRule[];
}
/** 0 is the player, 1 the partner. */
export type Side = 0 | 1;
export interface KeptDeck {
  side: Side;
  deck: Deck;
}
/** Teams, best first, or whose collection cannot make one valid deck. */
export type TeamResult = { teams: BuiltTeam[] } | { short: Side };

/** A broken team rule costs more than any deck can gain, so it only happens when there is no other way. */
const BREACH_COST = 100;
/** How many pairs of decks to improve, and how often to go back and forth between the two. */
const STARTS = 5;
const PASSES = 4;
const MIN_GAIN = 0.05;
const ANSWERS = 2;

const keyOf = (deck: Deck) => deck.cards.toSorted((a, b) => a - b).join();

export function createTeams(score: TeamScore, catalog: Catalog, sides: readonly [Search, Search]) {
  const leads = new Map<string, Float64Array>();
  /** The same decks come up again and again, so each is scored once. The forms are part of a deck. */
  function lead(deck: Deck): Float64Array {
    const key = `${deck.cards.join()}|${Object.entries(deck.forms).join()}`;
    let found = leads.get(key);
    if (!found) leads.set(key, (found = score.lead(deck)));
    return found;
  }
  const measure = (a: BuiltDeck, b: BuiltDeck): BuiltTeam => ({
    decks: [a, b],
    winRate: score.chance(lead(a.deck), lead(b.deck)),
    broken: brokenRules(a.deck.cards, b.deck.cards, catalog),
  });
  /** What teams are ordered by: the win rate, less what is uncertain, shifted towards the player's wishes. */
  function value(a: BuiltDeck, b: BuiltDeck): number {
    let cost = 0;
    for (const n of breaches(a.deck.cards, b.deck.cards, catalog).values()) cost += BREACH_COST * n;
    const apart = ({ metrics }: BuiltDeck, side: Side) => sides[side].wish(metrics) - UNCERTAINTY_PENALTY * (1 - metrics.confidence / 100);
    return score.chance(lead(a.deck), lead(b.deck)) - cost + (apart(a, 0) + apart(b, 1)) / 2;
  }

  /** The best teams from both collections. A deck that is kept stays exactly as it is, and only the other one is made. */
  function find(kept: KeptDeck | null = null): TeamResult {
    const options = ([0, 1] as const).map((side) => (kept?.side === side ? [sides[side].measure(kept.deck)] : sides[side].starts()));
    const [mine, theirs] = options as [BuiltDeck[], BuiltDeck[]];
    if (!mine.length) return { short: 0 };
    if (!theirs.length) return { short: 1 };

    const pairs = mine.flatMap((a) => theirs.map((b) => ({ a, b, value: value(a, b) }))).sort((x, y) => y.value - x.value);
    // Every start uses a deck that no better start has, or they would all end up as the same team.
    const starts: typeof pairs = [];
    for (const pair of pairs)
      if (starts.length < STARTS && starts.every((s) => (kept?.side === 0 || s.a !== pair.a) && (kept?.side === 1 || s.b !== pair.b))) starts.push(pair);

    const teams = new Map<string, { team: BuiltTeam; value: number }>();
    for (const start of starts) {
      let { a, b, value: best } = start;
      for (let pass = 0; pass < PASSES; pass++) {
        const before = best;
        if (kept?.side !== 0) a = sides[0].refine(a, (built) => value(built, b)) ?? a;
        if (kept?.side !== 1) b = sides[1].refine(b, (built) => value(a, built)) ?? b;
        best = value(a, b);
        if (best < before + MIN_GAIN) break;
      }
      teams.set(`${keyOf(a.deck)}|${keyOf(b.deck)}`, { team: measure(a, b), value: best });
    }
    const picked: BuiltTeam[] = [];
    const different = (x: BuiltTeam, y: BuiltTeam) => {
      const same = (i: Side, j: Side) => sharedCards(x.decks[i].deck.cards, y.decks[j].deck.cards);
      if (kept) return same(1 - kept.side as Side, 1 - kept.side as Side) <= MAX_SHARED_CARDS;
      // The same two decks the other way around are not a new idea either.
      return Math.max(same(0, 0) + same(1, 1), same(0, 1) + same(1, 0)) <= 2 * MAX_SHARED_CARDS;
    };
    for (const { team } of [...teams.values()].sort((x, y) => y.value - x.value))
      if (picked.length < ANSWERS && picked.every((p) => different(p, team))) picked.push(team);
    return { teams: picked };
  }

  return {
    find,
    /** The figures of a team exactly as it is. */
    team: (a: Deck, b: Deck): BuiltTeam => measure(sides[0].measure(a), sides[1].measure(b)),
  };
}

/** Whether something read from storage can be a team. */
export const isWholeTeam = (decks: readonly Deck[]): decks is Team => decks.length === 2 && decks.every((d) => d.cards.length === DECK_SIZE);
