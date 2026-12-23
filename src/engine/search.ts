import {
  DECK_SIZE,
  MAX_SHARED_CARDS,
  SLOT_RULES,
  type SlotRule,
} from "../config/deck-rules.ts";
import { sharedCards, type Engine } from "./engine.ts";
import type { CardId, Collection, Deck, DeckMetrics, Style } from "./types.ts";
import { countRole, isValidSet } from "./validate.ts";

export interface Player {
  collection: Collection;
  /** Trophy Road slots that are open; leave out for Ranked (all slots). */
  slots?: readonly SlotRule[];
}

export interface BuiltDeck {
  deck: Deck;
  metrics: DeckMetrics;
}

export interface Suggestion extends BuiltDeck {
  /** Name of the known deck, or null for a deck the app made itself. */
  name: string | null;
  experimental: boolean;
}

/** Cards more than this many levels under the average of the player's best 8 are too weak to suggest. */
const LEVEL_GAP = 3;
/** For a whole deck there must be this much to choose from, so then the best of the lower cards join. */
const MIN_POOL = 45;
const MIN_WIN_RATE = 47;
const ENOUGH_DECKS = 3;
/** Smaller differences are noise, so they are not called an improvement. */
export const MIN_GAIN = 0.3;

/** Repeatable random numbers: the same collection always gives the same decks. */
export function seededRandom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How well a deck fits a playing style, in score points. */
export function styleFit(engine: Engine, cards: readonly CardId[], m: DeckMetrics, style: Style): number {
  const count = (role: Parameters<typeof countRole>[1]) => countRole(cards, role, engine.catalog);
  switch (style) {
    case "defensive":
      return (55 - m.attackDefence) * 0.5;
    case "aggressive":
      return (m.attackDefence - 45) * 0.5;
    case "fast":
      return (12 - m.cycle) * 1.5;
    case "heavy":
      return (m.averageElixir - 3.5) * 6;
    case "air":
      return count("flying") * 2;
    case "bait":
      return count("swarm") * 2;
    case "siege":
      return cards.some((id) => {
        const r = engine.catalog.get(id)?.roles;
        return r?.includes("win-condition") && r.includes("building");
      })
        ? 8
        : 0;
    case "control":
      return Math.min(1, count("building")) * 3 + Math.min(1, count("big-spell")) * 3 + (50 - m.attackDefence) * 0.2;
    case "f2p":
      return (m.f2p - 60) * 0.3;
  }
}

export interface BuildOptions {
  locked?: readonly CardId[];
  excluded?: ReadonlySet<CardId>;
  style?: Style;
}

export type BuildFailure = "too-many-cards" | "not-owned" | "locked-excluded" | "no-valid-deck";

export function createSearch(engine: Engine, player: Player) {
  const { catalog } = engine;
  const { collection } = player;
  const slots = player.slots ?? SLOT_RULES;

  const build = (cards: readonly CardId[]): BuiltDeck | null => {
    const deck = engine.arrange(cards, collection, slots);
    return deck && { deck, metrics: engine.metrics(deck, collection) };
  };
  /** The numbers of a deck exactly as it is, without choosing other forms. */
  const measure = (deck: Deck): BuiltDeck => ({ deck, metrics: engine.metrics(deck, collection) });
  const valid = (cards: readonly CardId[], excluded?: ReadonlySet<CardId>) =>
    isValidSet(cards, { catalog, collection, slots, excluded });

  const playableCards = [...collection.values()].filter((c) => (catalog.get(c.id)?.roles.length ?? 0) > 0);
  const levels = playableCards.map((c) => c.level).sort((a, b) => b - a);
  const best8 = levels.slice(0, DECK_SIZE);
  const swapFloor = best8.reduce((a, b) => a + b, 0) / (best8.length || 1) - LEVEL_GAP;
  const deckFloor = Math.min(swapFloor, levels[MIN_POOL - 1] ?? 0);
  /** An owned card that lags so far behind that it would lose its fights. */
  const tooLow = (id: CardId, floor = swapFloor) => (collection.get(id)?.level ?? Infinity) < floor;

  /**
   * Owned cards with a known role and a level to play with. A swap can wait for
   * an upgrade, so there the limit is strict; a whole deck needs enough choice.
   */
  function pool(excluded?: ReadonlySet<CardId>, floor = swapFloor): CardId[] {
    return playableCards
      .filter((c) => c.level >= floor && !excluded?.has(c.id))
      .map((c) => c.id)
      .sort((a, b) => a - b);
  }

  /**
   * Keeps making the best single swap until nothing improves. `value` returns
   * null for decks that are not allowed.
   */
  function climb(
    start: readonly CardId[],
    options: {
      pool: readonly CardId[];
      locked?: ReadonlySet<CardId>;
      excluded?: ReadonlySet<CardId>;
      maxSwaps?: number;
      value: (built: BuiltDeck) => number | null;
      allow?: (cards: readonly CardId[]) => boolean;
    },
  ): BuiltDeck | null {
    let current = build(start);
    let best = current ? (options.value(current) ?? -Infinity) : -Infinity;
    let cards = [...start];
    for (let step = 0; step < (options.maxSwaps ?? 12); step++) {
      let next: { cards: CardId[]; built: BuiltDeck; value: number } | null = null;
      for (let i = 0; i < cards.length; i++) {
        if (options.locked?.has(cards[i]!)) continue;
        for (const id of options.pool) {
          if (cards.includes(id)) continue;
          const trial = cards.with(i, id);
          if (!valid(trial, options.excluded) || options.allow?.(trial) === false) continue;
          const built = build(trial);
          const value = built && options.value(built);
          if (built && value !== null && value > (next?.value ?? best) + 1e-9)
            next = { cards: trial, built, value };
        }
      }
      if (!next) break;
      ({ cards, built: current, value: best } = next);
    }
    return best === -Infinity ? null : current;
  }

  function randomDeck(from: readonly CardId[], locked: readonly CardId[], random: () => number, excluded?: ReadonlySet<CardId>): CardId[] | null {
    const pick = (ids: readonly CardId[]) => ids[Math.floor(random() * ids.length)];
    const withRole = (...roles: string[]) =>
      from.filter((id) => catalog.get(id)?.roles.some((r) => roles.includes(r)));
    const needs = [
      withRole("win-condition"),
      withRole("small-spell", "big-spell"),
      withRole("anti-air"),
      withRole("anti-air"),
    ];
    for (let attempt = 0; attempt < 60; attempt++) {
      const cards = [...locked];
      const add = (id: CardId | undefined) => {
        if (id !== undefined && cards.length < DECK_SIZE && !cards.includes(id)) cards.push(id);
      };
      for (const need of needs) add(pick(need));
      for (let i = 0; i < 40 && cards.length < DECK_SIZE; i++) add(pick(from));
      if (valid(cards, excluded) && build(cards)) return cards;
    }
    return null;
  }

  /**
   * Up to five different decks: known strong ones first, then own ideas. Decks
   * that need upgrades only fill up when hardly anything can be played now.
   */
  function recommend(excluded?: ReadonlySet<CardId>): { decks: Suggestion[]; notes: string[] } {
    const decks: Suggestion[] = [];
    const notes: string[] = [];
    const different = (cards: readonly CardId[]) =>
      decks.every((d) => sharedCards(d.deck.cards, cards) <= MAX_SHARED_CARDS);

    const playable = engine.metaDecks
      .filter(({ meta }) => valid(meta.cards, excluded))
      .flatMap(({ meta }) => {
        const built = build(meta.cards);
        return built ? [{ ...built, name: meta.name, experimental: false }] : [];
      });
    const good = playable
      .filter((d) => d.metrics.winRate >= MIN_WIN_RATE)
      .map((built) => ({ built, low: built.deck.cards.filter((id) => tooLow(id, deckFloor)).length }))
      .sort((a, b) => a.low - b.low || b.built.metrics.score - a.built.metrics.score);
    const take = (list: typeof good) => {
      for (const { built } of list) if (decks.length < ENOUGH_DECKS && different(built.deck.cards)) decks.push(built);
    };
    take(good.filter((d) => !d.low));
    if (decks.length < ENOUGH_DECKS)
      notes.push(
        `${["No known decks fit", "Only 1 known deck fits"][decks.length] ?? `Only ${decks.length} known decks fit`} your collection. Known decks need cards you own that are not far behind your best cards in level, a predicted win rate of at least ${MIN_WIN_RATE}%, and at least 3 different cards.`,
      );

    const from = pool(excluded, deckFloor);
    const random = seededRandom(from.reduce((n, id) => (Math.imul(n, 31) + id) | 0, 7));
    const known = decks.length;
    for (let n = 0; n < 2; n++) {
      let best: BuiltDeck | null = null;
      for (let start = 0; start < 5; start++) {
        const first = randomDeck(from, [], random, excluded);
        const found =
          first &&
          climb(first, {
            pool: from,
            excluded,
            allow: different,
            value: (b) => (b.metrics.exactGames || !different(b.deck.cards) ? null : b.metrics.score),
          });
        if (found && found.metrics.score > (best?.metrics.score ?? -Infinity)) best = found;
      }
      if (best && best.metrics.winRate >= MIN_WIN_RATE)
        decks.push({ ...best, name: null, experimental: true });
    }
    if (decks.length - known < 2)
      notes.push("Your collection does not have enough usable cards for two new decks that are different and good enough.");
    const ready = decks.length;
    take(good.filter((d) => d.low));
    if (decks.length > ready) notes.push("Some decks need upgrades first. Each of them says which cards are too low.");
    return { decks, notes };
  }

  /** Works out an idea: starts from the known deck that needs the fewest changes. */
  function buildAround(options: BuildOptions): (BuiltDeck & { basedOn: string | null }) | { failure: BuildFailure; cards: CardId[] } {
    const { excluded, style } = options;
    const locked = [...new Set(options.locked ?? [])];
    if (locked.length > DECK_SIZE) return { failure: "too-many-cards", cards: locked };
    const missing = locked.filter((id) => !collection.has(id));
    if (missing.length) return { failure: "not-owned", cards: missing };
    const banned = locked.filter((id) => excluded?.has(id));
    if (banned.length) return { failure: "locked-excluded", cards: banned };

    const from = pool(excluded, deckFloor);
    const closest = (target: CardId, options: readonly CardId[]) =>
      options.reduce<CardId | undefined>(
        (best, id) =>
          best === undefined || engine.similarity(id, target) > engine.similarity(best, target) ? id : best,
        undefined,
      );

    let best: (BuiltDeck & { basedOn: string | null; value: number }) | null = null;
    const consider = (cards: CardId[], basedOn: string | null, kept: number) => {
      if (!valid(cards, excluded)) return;
      const built = build(cards);
      if (!built) return;
      const value =
        built.metrics.score + kept + (style ? styleFit(engine, cards, built.metrics, style) : 0);
      if (!best || value > best.value) best = { ...built, basedOn, value };
    };

    for (const { meta } of engine.metaDecks) {
      const cards = [...meta.cards];
      for (const id of locked) {
        if (cards.includes(id)) continue;
        const out = closest(id, cards.filter((c) => !locked.includes(c)));
        if (out !== undefined) cards[cards.indexOf(out)] = id;
      }
      for (const id of [...cards]) {
        if (locked.includes(id) || (collection.has(id) && !tooLow(id, deckFloor) && !excluded?.has(id))) continue;
        const replacement = closest(id, from.filter((c) => !cards.includes(c)));
        if (replacement !== undefined) cards[cards.indexOf(id)] = replacement;
      }
      const kept = sharedCards(cards, meta.cards);
      consider(cards, kept >= 5 ? meta.name : null, kept);
    }
    if (!best) {
      const random = seededRandom(locked.reduce((n, id) => (Math.imul(n, 31) + id) | 0, 11));
      for (let i = 0; i < 40; i++) {
        const cards = randomDeck(from, locked, random, excluded);
        if (cards) consider(cards, null, 0);
      }
    }
    return best ?? { failure: "no-valid-deck", cards: locked };
  }

  /**
   * Looks for a variant with a higher score. The locked cards stay first; only
   * when that gives nothing may one of them go.
   */
  function improve(base: BuiltDeck, options: BuildOptions = {}): (BuiltDeck & { gaveUp: CardId | null }) | null {
    const { excluded, style } = options;
    const locked = options.locked ?? [];
    const baseStyle = style ? styleFit(engine, base.deck.cards, base.metrics, style) : 0;
    const attempt = (keep: readonly CardId[]) => {
      const found = climb(base.deck.cards, {
        pool: pool(excluded),
        locked: new Set(keep),
        excluded,
        maxSwaps: 3,
        value: ({ deck, metrics }) => {
          if (metrics.winRate < base.metrics.winRate) return null;
          if (style && styleFit(engine, deck.cards, metrics, style) < baseStyle - 2) return null;
          return metrics.score;
        },
      });
      return found && found.metrics.score >= base.metrics.score + MIN_GAIN ? found : null;
    };
    const kept = attempt(locked);
    if (kept) return { ...kept, gaveUp: null };
    let best: (BuiltDeck & { gaveUp: CardId | null }) | null = null;
    for (const id of locked) {
      const found = attempt(locked.filter((c) => c !== id));
      if (found && !found.deck.cards.includes(id) && found.metrics.score > (best?.metrics.score ?? -Infinity))
        best = { ...found, gaveUp: id };
    }
    return best;
  }

  /** Same deck idea for at least 2 elixir less in total, in at most 3 swaps. */
  function cheaper(base: BuiltDeck, options: BuildOptions = {}): BuiltDeck | null {
    const target = base.metrics.averageElixir - 0.25;
    const found = climb(base.deck.cards, {
      pool: pool(options.excluded),
      locked: new Set(options.locked),
      excluded: options.excluded,
      maxSwaps: 3,
      value: ({ metrics }) => metrics.score - 100 * Math.max(0, metrics.averageElixir - target),
    });
    return found && found.metrics.averageElixir <= target + 1e-9 ? found : null;
  }

  /** Replaces the given cards and changes as little else as possible. */
  function without(base: BuiltDeck, remove: readonly CardId[], options: BuildOptions = {}): BuiltDeck | null {
    const excluded = new Set([...(options.excluded ?? []), ...remove]);
    const from = pool(excluded);
    const keep = (options.locked ?? []).filter((id) => !excluded.has(id));
    const cards = base.deck.cards.filter((id) => !excluded.has(id));
    let best: BuiltDeck | null = null;
    const fill = (current: CardId[], left: number) => {
      if (!left) {
        const built = valid(current, excluded) ? build(current) : null;
        if (built && built.metrics.score > (best?.metrics.score ?? -Infinity)) best = built;
        return;
      }
      for (const id of from) if (!current.includes(id)) fill([...current, id], left - 1);
    };
    const gaps = DECK_SIZE - cards.length;
    if (gaps <= 2) fill(cards, gaps);
    if (best) return best;
    const rebuilt = buildAround({ locked: gaps > 2 ? cards : keep, excluded });
    return "failure" in rebuilt ? null : rebuilt;
  }

  /** The best replacement for one card, and what the swap does to the score. */
  function bestReplacement(base: BuiltDeck, id: CardId, excluded?: ReadonlySet<CardId>) {
    const i = base.deck.cards.indexOf(id);
    let best: { card: CardId; built: BuiltDeck } | null = null;
    for (const card of pool(excluded)) {
      if (base.deck.cards.includes(card)) continue;
      const cards = base.deck.cards.with(i, card);
      const built = valid(cards, excluded) ? build(cards) : null;
      if (built && built.metrics.score > (best?.built.metrics.score ?? -Infinity)) best = { card, built };
    }
    return best && { card: best.card, scoreChange: best.built.metrics.score - base.metrics.score };
  }

  return { owns: (id: CardId) => collection.has(id), build, measure, pool, tooLow: (id: CardId) => tooLow(id), recommend, buildAround, improve, cheaper, without, bestReplacement };
}

export type Search = ReturnType<typeof createSearch>;
