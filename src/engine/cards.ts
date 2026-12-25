import { DECK_SIZE } from "../config/deck-rules.ts";
import type { DeckStat, GameMode, ModeStats, PeriodStats, StatsFile } from "./baseline.ts";
import type { Engine } from "./engine.ts";
import { addDecks, type Opponents } from "./heights.ts";
import { pairKey } from "./model.ts";
import type { CardId, Deck, ModelFile, ModelMember } from "./types.ts";

/** Below this many games a win rate or a share is mostly luck. */
export const MIN_CARD_GAMES = 50;
const PERIOD_DAYS = 7;
const LIST = 6;
const DECKS = 3;

/** A partner is in at least this share of the decks with the card, and this many times more often than by chance. */
const MIN_TOGETHER = 0.05;
const MIN_LIFT = 1.3;

/**
 * The models in the ensemble differ as much as if each had learned from its own
 * draw of battles. An effect counts from this many times that spread.
 */
const CLEAR_EFFECT = 2;
/** Smaller effects are left out, in points of win rate. */
const MIN_POINTS = 0.5;
const MIN_PAIR_POINTS = 0.25;
/** Two cards have to have met or been together about this often in the battles the model learned from. */
const MIN_SEEN = 100;
/**
 * Whether newer battles confirmed what the model says two cards add to each other.
 * Tested on 2026-12-24 with 29,483 battles from after the training, for the pairs
 * this page would list: on Trophy Road the extra came back 1.8 (± 0.3) times as large
 * as learned, in Ranked 0.3 (± 0.4) times, which can just as well be nothing. Bad pairs
 * did not come back in either mode, so those are never listed. Counters did come back
 * in both: 1.5 (± 0.1) times in Ranked and 1.1 (± 0.1) times on Trophy Road.
 */
export const PAIRS_CONFIRMED: Record<GameMode, boolean> = { ranked: false, ladder: true };

export interface CardUse {
  days: number;
  battles: number;
  games: number;
  /** 0-1: the share of all decks that hold the card. */
  share: number;
  /** 0-100, with the margin within which it is right 19 out of 20 times; null with too few games. */
  won: { rate: number; margin: number } | null;
}

export interface Partner {
  card: CardId;
  /** 0-1: the share of the decks with the card that hold the partner too. */
  together: number;
  /** How many times more often than two cards that have nothing to do with each other. */
  lift: number;
}

export interface CardEffect {
  card: CardId;
  /** Points of win rate, seen from the card the report is about. */
  points: number;
  /** 0-1: the share of the decks around the player that hold the other card, or of all decks in this mode as long as that is not counted. Null without either. */
  met: number | null;
}

export interface CardReport {
  /** Counted at every height in this mode together; null when nothing was collected. */
  use: CardUse | null;
  /** Counted in everything that is played around the player, or as long as that is not counted (`all`) in the popular decks there; null without any. */
  around: { share: number; games: number; all: boolean } | null;
  /** Counted in the popular decks of this mode, and the games behind it. */
  partners: Partner[];
  partnerGames: number;
  /** What the model expects a pair to add; null when newer battles did not confirm that in this mode. */
  extras: CardEffect[] | null;
  /** Decks with this card that the model learned from; null when the model knows nothing about one card against another. */
  learned: number | null;
  /** Strongest first. */
  counters: CardEffect[];
  goodAgainst: CardEffect[];
  /** The popular decks around the player that the card does worst and best against. */
  hardDecks: DeckEffect[];
  easyDecks: DeckEffect[];
  /** Popular decks with the card: those around the player first, then from any height in this mode. */
  decks: { deck: DeckStat; around: boolean }[];
}
export interface DeckEffect {
  name: string;
  deck: Deck;
  points: number;
}

const deckKey = (cards: readonly CardId[]) => cards.toSorted((a, b) => a - b).join();
const mostPlayed = (a: DeckStat, b: DeckStat) => b.games - a.games;
const sum = (decks: readonly DeckStat[]) => decks.reduce((n, d) => n + d.games, 0);

/** Every popular deck of a mode once. A deck can be popular at one height only, or just in total. */
export function popularDecks({ decks, heights = [] }: ModeStats): DeckStat[] {
  const all = new Map(addDecks(heights.map((h) => h.decks)).map((d) => [deckKey(d.cards), d]));
  for (const deck of decks) if (deck.games > (all.get(deckKey(deck.cards))?.games ?? 0)) all.set(deckKey(deck.cards), deck);
  return [...all.values()].sort(mostPlayed);
}

/** The period of a mode to count in: a week, or the longest there is as long as collecting has not run that long. */
const period = ({ periods }: ModeStats): PeriodStats | undefined => periods.find((p) => p.days === PERIOD_DAYS) ?? periods.at(-1);

function countOf(card: CardId, { days, battles, cards }: PeriodStats): CardUse {
  const [, games, wins] = cards.find(([id]) => id === card) ?? [card, 0, 0];
  const won = games >= MIN_CARD_GAMES ? { rate: (100 * wins) / games, margin: 98 / Math.sqrt(games) } : null;
  return { days, battles, games, share: battles ? games / (2 * battles) : 0, won };
}

/**
 * The cards that belong with this one: often in the same deck, and much more often
 * than chance would have it. The two count together, so neither a card that is in
 * every deck nor a rare curiosity comes out on top.
 */
export function partnersOf(card: CardId, decks: readonly DeckStat[]): Partner[] {
  const games = sum(decks);
  const mine = decks.filter((d) => d.cards.includes(card));
  const own = sum(mine);
  if (own < MIN_CARD_GAMES) return [];
  const uses = new Map<CardId, number>();
  for (const d of decks) for (const id of d.cards) uses.set(id, (uses.get(id) ?? 0) + d.games);
  const both = new Map<CardId, number>();
  for (const d of mine) for (const id of d.cards) if (id !== card) both.set(id, (both.get(id) ?? 0) + d.games);
  const weight = ({ together, lift }: Partner) => together * Math.log(lift);
  return [...both]
    .map(([id, n]): Partner => ({ card: id, together: n / own, lift: (n * games) / (own * uses.get(id)!) }))
    .filter((p) => p.together >= MIN_TOGETHER && p.lift >= MIN_LIFT)
    .sort((a, b) => weight(b) - weight(a) || a.card - b.card)
    .slice(0, LIST);
}

/** What a weight in every member of the model comes to, or null when it is too small or too uncertain to mention. */
function effect({ members }: ModelFile, weight: (member: ModelMember) => number, least: number): number | null {
  const all = members.map(weight);
  const mean = members.reduce((n, m, i) => n + m.share * all[i]!, 0);
  const points = 100 / (1 + Math.exp(-mean)) - 50;
  // A single model cannot tell how sure it is.
  const spread = Math.sqrt(all.reduce((n, w) => n + (w - mean) ** 2, 0) / (all.length - 1));
  return all.length > 1 && Math.abs(points) >= least && Math.abs(mean) >= CLEAR_EFFECT * spread ? points : null;
}

/** What a card does against another one in the other deck, on top of how strong both are in general. */
const against = ({ matchups = {} }: ModelMember, card: CardId, other: CardId) =>
  card === other ? 0 : (matchups[pairKey(card, other)] ?? 0) * (card < other ? 1 : -1);

export function cardReport(
  card: CardId,
  { engine, stats, opponents, mode }: { engine: Engine; stats: StatsFile | null; opponents: Opponents | null; mode: GameMode },
): CardReport {
  const { model, catalog, field } = engine;
  const counted = stats?.modes[mode];
  const recent = counted && period(counted);
  const popular = counted ? popularDecks(counted) : [];
  const holding = popular.filter((d) => d.cards.includes(card));
  const around = opponents?.decks.filter((d) => d.cards.includes(card)).sort(mostPlayed) ?? [];

  const uses = (id: CardId) => model.support.cards[id] ?? 0;
  const learnedDecks = Object.values(model.support.cards).reduce((a, b) => a + b, 0) / DECK_SIZE;
  const others = [...catalog.keys()].filter((id) => id !== card);
  const met = (id: CardId) => (opponents?.met ? (opponents.met.get(id) ?? 0) : recent ? countOf(id, recent).share : null);
  const near = (): CardReport["around"] => {
    if (!opponents) return null;
    if (opponents.met) return { share: opponents.met.get(card) ?? 0, games: opponents.games, all: true };
    const games = sum(opponents.decks);
    return games ? { share: sum(around) / games, games, all: false } : null;
  };
  const effects = (seen: (id: CardId) => number, weight: (member: ModelMember, id: CardId) => number, least: number) =>
    others
      .flatMap((id): CardEffect[] => {
        const points = seen(id) >= MIN_SEEN ? effect(model, (m) => weight(m, id), least) : null;
        return points === null ? [] : [{ card: id, points, met: met(id) }];
      })
      .sort((a, b) => b.points - a.points || a.card - b.card);
  const best = <T extends { points: number }>(list: readonly T[], most: number) => list.filter((e) => e.points > 0).slice(0, most);
  const worst = <T extends { points: number }>(list: readonly T[], most: number) => list.filter((e) => e.points < 0).toReversed().slice(0, most);

  const knows = model.members.some((m) => m.matchups);
  // How often two cards met is not kept, but it follows from how often each was played.
  const matchups = knows ? effects((id) => (uses(card) * uses(id)) / learnedDecks, (m, id) => against(m, card, id), MIN_POINTS) : [];
  const extras = effects((id) => model.support.pairs[pairKey(card, id)] ?? 0, (m, id) => m.pairs?.[pairKey(card, id)] ?? 0, MIN_PAIR_POINTS);

  const inField = (knows && uses(card) >= MIN_SEEN ? field : [])
    .flatMap(({ deck, meta }): DeckEffect[] => {
      const points = effect(model, (m) => deck.cards.reduce((n, id) => n + against(m, card, id), 0), MIN_POINTS);
      return points === null ? [] : [{ name: meta.name, deck, points }];
    })
    .sort((a, b) => b.points - a.points);
  // Variants of one deck have the same name, and saying it once is enough.
  const once = (list: readonly DeckEffect[]) => list.filter((d, i) => list.findIndex((x) => x.name === d.name) === i);

  return {
    use: recent ? countOf(card, recent) : null,
    around: near(),
    partners: partnersOf(card, popular),
    partnerGames: sum(holding),
    extras: PAIRS_CONFIRMED[mode] ? best(extras, LIST) : null,
    learned: knows ? uses(card) : null,
    counters: worst(matchups, LIST),
    goodAgainst: best(matchups, LIST),
    hardDecks: once(worst(inField, inField.length)).slice(0, DECKS),
    easyDecks: once(best(inField, inField.length)).slice(0, DECKS),
    decks: [
      ...around.map((deck) => ({ deck, around: true })),
      ...holding.filter((d) => !around.some((a) => deckKey(a.cards) === deckKey(d.cards))).map((deck) => ({ deck, around: false })),
    ].slice(0, DECKS),
  };
}
