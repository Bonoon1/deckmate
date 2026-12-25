import { DECK_SIZE, MIN_ANTI_AIR, type SlotRule } from "../config/deck-rules.ts";
import { sharedCards } from "./engine.ts";
import type { Catalog } from "./levels.ts";
import type { BuiltDeck } from "./search.ts";
import type { CardId, Collection, Deck } from "./types.ts";

/** What a collection lacks for a number of decks that share no card. */
export interface Shortage {
  need: "cards" | "win-condition" | "spell" | "anti-air";
  have: number;
  want: number;
}

const NEEDS: [Shortage["need"], perDeck: number, roles: readonly string[]][] = [
  ["cards", DECK_SIZE, []],
  ["win-condition", 1, ["win-condition"]],
  ["spell", 1, ["small-spell", "big-spell"]],
  ["anti-air", MIN_ANTI_AIR, ["anti-air"]],
];

/**
 * Counting is enough to know whether the decks can be made: a deck needs at most
 * four special cards, so there is always room to spread them. Champions count
 * only as far as there are slots for them.
 */
export function shortages(cards: readonly CardId[], decks: number, catalog: Catalog, slots: readonly SlotRule[]): Shortage[] {
  const room = decks * championSlots(slots);
  return NEEDS.flatMap(([need, perDeck, roles]) => {
    const fitting = cards.filter((id) => !roles.length || catalog.get(id)?.roles.some((r) => roles.includes(r)));
    const champions = fitting.filter((id) => catalog.get(id)?.rarity === "champion").length;
    const have = fitting.length - champions + Math.min(champions, room);
    return have < perDeck * decks ? [{ need, have, want: perDeck * decks }] : [];
  });
}
const championSlots = (slots: readonly SlotRule[]) => slots.filter((s) => s.accepts.includes("champion")).length;

/**
 * Deals cards over the decks until each has eight and keeps to the rules. The
 * cards that are there stay. Finds an answer whenever `shortages` is empty.
 */
function deal(start: readonly (readonly CardId[])[], bestFirst: readonly CardId[], catalog: Catalog, slots: readonly SlotRule[]): CardId[][] | null {
  const isChampion = (id: CardId) => catalog.get(id)?.rarity === "champion";
  const most = championSlots(slots);
  const tryOrder = (order: readonly CardId[]) => {
    const decks = start.map((d) => [...d]);
    const left = new Set(order);
    for (const [, perDeck, roles] of [...NEEDS.slice(1), NEEDS[0]!]) {
      const has = (id: CardId) => !roles.length || !!catalog.get(id)?.roles.some((r) => roles.includes(r));
      for (let round = 0; round < perDeck; round++)
        for (const deck of decks) {
          // A popular deck may lack something and is complete all the same.
          if (deck.length === DECK_SIZE || deck.filter(has).length > round) continue;
          const full = deck.filter(isChampion).length >= most;
          const card = [...left].find((id) => has(id) && !(full && isChampion(id)));
          if (card === undefined) return null;
          deck.push(card);
          left.delete(card);
        }
    }
    return decks;
  };
  // Champions are the only cards with a limit per deck, so when they are needed they go first.
  return tryOrder(bestFirst) ?? tryOrder([...bestFirst.filter(isChampion), ...bestFirst.filter((id) => !isChampion(id))]);
}

/** The collection as it counts where no card plays above a certain level, such as in a Crown Series league. */
export const capLevels = (collection: Collection, cap: number): Collection =>
  new Map([...collection].map(([id, card]) => [id, card.level > cap ? { ...card, level: cap } : card]));

export interface WarTools<T extends BuiltDeck> {
  /** How many decks: four for a Clan War, three or four for Crown Series. */
  count: number;
  catalog: Catalog;
  slots: readonly SlotRule[];
  /** Every card that may be used, best first. */
  cards: readonly CardId[];
  /** Known decks the player can make. */
  known: readonly T[];
  /** These cards as a deck, or null when they do not fit the slots. */
  arrange: (cards: readonly CardId[]) => Deck | null;
  measure: (deck: Deck) => BuiltDeck;
  /** Like `measure` and much faster, with figures for which `value` is never lower. */
  atBest: (deck: Deck) => BuiltDeck;
  valid: (cards: readonly CardId[]) => boolean;
  value: (built: BuiltDeck) => number;
  climb: (start: readonly CardId[], pool: readonly CardId[], value: (built: BuiltDeck) => number) => BuiltDeck | null;
}

/** How many sets of known decks to start from, next to one made from scratch. */
const STARTS = 2;
const PASSES = 6;
/** Cards passed on per pass at most. */
const MOVES = 4;

/** The best decks without a shared card, or null when there are not enough cards. */
export function warDecks({ count, catalog, slots, cards, known, arrange, measure, atBest, valid, value, climb }: WarTools<BuiltDeck>): BuiltDeck[] | null {
  if (shortages(cards, count, catalog, slots).length) return null;
  const without = (decks: readonly (readonly CardId[])[]) => cards.filter((id) => !decks.some((d) => d.includes(id)));

  /** Known decks that share nothing and leave enough for the others, starting with one of them. */
  const familyOf = (first: BuiltDeck) => {
    const family: BuiltDeck[] = [];
    for (const deck of [first, ...ranked]) {
      if (family.length === count || family.some((d) => sharedCards(d.deck.cards, deck.deck.cards))) continue;
      const decks = [...family, deck].map((d) => d.deck.cards);
      if (!shortages(without(decks), count - decks.length, catalog, slots).length) family.push(deck);
    }
    return family;
  };
  const ranked = known.toSorted((a, b) => value(b) - value(a));
  const total = (decks: readonly BuiltDeck[]) => decks.reduce((n, d) => n + value(d), 0);
  const families = ranked
    .slice(0, 12)
    .map(familyOf)
    .sort((a, b) => b.length - a.length || total(b) - total(a));
  const starts = [...families.slice(0, STARTS), []].flatMap((family) => {
    const own = family.map((d) => d.deck.cards);
    const dealt = deal([...own, ...Array.from({ length: count - own.length }, () => [])], without(own), catalog, slots);
    const decks = dealt?.flatMap((d) => arrange(d) ?? []).map(measure);
    return decks?.length === count ? [decks] : [];
  });

  interface Exact {
    built: BuiltDeck;
    value: number;
  }
  interface Option {
    /** What the deck is worth at most. */
    most: number;
    /** Worked out only for a deck that can still win. */
    exact: () => Exact;
  }
  const tried = new Map<string, Option | null>();
  /** One card of a deck replaced. The same decks come up again and again, so each is worked out once. */
  function swap({ deck }: BuiltDeck, at: number, card: CardId): Option | null {
    const next = deck.cards.with(at, card);
    const key = next.toSorted((a, b) => a - b).join();
    const before = tried.get(key);
    if (before !== undefined) return before;
    const arranged = valid(next) ? arrange(next) : null;
    let known: Exact | undefined;
    const option = arranged && {
      most: value(atBest(arranged)),
      exact: () => {
        if (!known) {
          const built = measure(arranged);
          known = { built, value: value(built) };
        }
        return known;
      },
    };
    tried.set(key, option);
    return option;
  }

  /**
   * Two decks can both gain when one passes a card on to the other. It gets
   * back what the other gives up, or a card that no deck uses yet.
   */
  function passOn(decks: BuiltDeck[]): boolean {
    const better = (a: Exact | null, b: Option | null) => {
      if (!b || (a && b.most <= a.value)) return a;
      const found = b.exact();
      return !a || found.value > a.value ? found : a;
    };
    const bench = without(decks.map((d) => d.deck.cards));
    const values = decks.map(value);
    let best: { gain: number; from: number; to: number; giver: BuiltDeck; taker: BuiltDeck } | null = null;
    decks.forEach((giver, from) =>
      giver.deck.cards.forEach((card, at) => {
        const filled = bench.reduce<Exact | null>((found, id) => better(found, swap(giver, at, id)), null);
        decks.forEach((taker, to) => {
          if (to === from) return;
          taker.deck.cards.forEach((back, place) => {
            const least = values[from]! + values[to]! + (best?.gain ?? 1e-6);
            const taking = swap(taker, place, card);
            if (!taking) return;
            const giving = swap(giver, at, back);
            // A hair of room, because the order of adding up changes the last decimals.
            if (taking.most + Math.max(filled?.value ?? -Infinity, giving?.most ?? -Infinity) < least - 1e-6) return;
            const taken = taking.exact();
            const given = better(filled, giving);
            const gain = given ? taken.value + given.value - values[from]! - values[to]! : 0;
            if (given && gain > (best?.gain ?? 1e-6)) best = { gain, from, to, giver: given.built, taker: taken.built };
          });
        });
      }),
    );
    if (!best) return false;
    const { from, to, giver, taker } = best as { from: number; to: number; giver: BuiltDeck; taker: BuiltDeck };
    decks[from] = giver;
    decks[to] = taker;
    return true;
  }

  const results = starts.map((start) => {
    const decks = [...start];
    for (let pass = 0; pass < PASSES; pass++) {
      const before = total(decks);
      // Better cards from what no deck uses yet.
      for (let i = 0; i < decks.length; i++)
        decks[i] = climb(decks[i]!.deck.cards, without(decks.map((d) => d.deck.cards)), value) ?? decks[i]!;
      for (let moves = 0; moves < MOVES && passOn(decks); moves++);
      if (total(decks) < before + 0.05) break;
    }
    return decks;
  });
  const best = results.toSorted((a, b) => total(b) - total(a))[0];
  return best ? best.toSorted((a, b) => value(b) - value(a)) : null;
}

/** Far more than any collection needed so far. After this many steps the best set until then is the answer. */
const MAX_STEPS = 20_000;
/** As many of these decks as possible without a shared card, and of all such sets the best. */
export function mostApart<T extends BuiltDeck>(known: readonly T[], count: number, value: (built: T) => number): T[] {
  type Ranked = { built: T; value: number };
  let best: { decks: T[]; total: number } = { decks: [], total: 0 };
  let steps = 0;
  const add = (picked: T[], total: number, from: readonly Ranked[]) => {
    if (picked.length > best.decks.length || (picked.length === best.decks.length && total > best.total)) best = { decks: picked, total };
    if (picked.length === count) return;
    for (let i = 0; i < from.length && steps < MAX_STEPS; i++) {
      // The best first, so what is left can never add more than the next few.
      const next = from.slice(i, i + count - picked.length);
      const most = picked.length + next.length;
      if (most < best.decks.length || (most === best.decks.length && total + next.reduce((n, d) => n + d.value, 0) <= best.total)) return;
      steps++;
      const { built, value } = from[i]!;
      add([...picked, built], total + value, from.slice(i + 1).filter((d) => !sharedCards(d.built.deck.cards, built.deck.cards)));
    }
  };
  add([], 0, known.map((built) => ({ built, value: value(built) })).sort((a, b) => b.value - a.value));
  return best.decks;
}
