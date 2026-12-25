import {
  DECK_SIZE,
  MAX_GAME_LEVEL,
  MAX_SHARED_CARDS,
  MIN_ANTI_AIR,
  SLOT_RULES,
  WAR_DECKS,
  type SlotRule,
} from "../config/deck-rules.ts";
import { sharedCards, type Engine } from "./engine.ts";
import { mostPreference, preference, type Priorities } from "./preferences.ts";
import type { CardId, Collection, Deck, DeckMetrics, Style } from "./types.ts";
import { countRole, isValidSet } from "./validate.ts";
import { mostApart, shortages, warDecks, type Shortage } from "./war.ts";

export interface Player {
  collection: Collection;
  /** Trophy Road slots that are open; leave out for Ranked (all slots). */
  slots?: readonly SlotRule[];
  /** Cards the player never wants to be given. Only a card the player puts in a deck stays there. */
  excluded?: readonly CardId[];
  priorities?: Priorities;
  /** Only give decks that many people play, and none the app would put together itself. */
  popular?: boolean;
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

/** One card for another, and what that does to the deck. */
export interface TestedSwap {
  out: CardId;
  in: CardId;
  built: BuiltDeck;
  scoreChange: number;
}

export interface Counter extends Suggestion {
  /** Predicted win rate (0-100) against each chosen deck, in the same order. */
  each: number[];
  /** The average of those. */
  mean: number;
}

/** One card, one level higher. */
export interface Upgrade {
  card: CardId;
  /** The level it has now. */
  level: number;
  /** How many of the decks hold it. */
  used: number;
  /** Points of win rate for each deck, in the same order; 0 where the card is not in it. */
  each: number[];
  /** The average of those. */
  mean: number;
}

/** An upgrade that adds fewer points than this would show as 0.0. */
export const CLEAR_GAIN = 0.05;

/** Cards more than this many levels under the average of the player's best 8 are too weak to suggest. */
const LEVEL_GAP = 3;
/** For a whole deck there must be this much to choose from, so then the best of the lower cards join. */
const MIN_POOL = 45;
const MIN_WIN_RATE = 47;
const ENOUGH_DECKS = 3;
/** How many decks to show at first. Two of them are the app's own, unless only popular decks may come out. */
const MOST_DECKS = 5;
/** In the full list of known decks two may be more alike, as long as they are not the same deck with one other card. */
const SHARED_IN_LIST = DECK_SIZE - 2;
/** How many new decks the player gets when asking for more. */
export const MORE_NEW = 3;
/**
 * Four war decks need more cards than are up to level, so there a low card costs
 * points per level instead. About what one level did in the collected battles.
 * Only for when the win rate itself does not count levels.
 */
const LOW_LEVEL_COST = 1.5;
/** A search finds decks the model thinks too highly of, so in a war a deck that people really play gets this many points. */
const PROVEN_DECK = 2;
/** Of popular decks that differ in one card the most played one comes out, unless another scores this much higher. */
const CLEARLY_BETTER = 1;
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

export type BuildFailure = "too-many-cards" | "not-owned" | "no-role" | "locked-excluded" | "no-valid-deck" | "not-popular";
/** How many answers a tool gives at most. */
const ANSWERS = 3;

export function createSearch(engine: Engine, player: Player) {
  const { catalog } = engine;
  const { collection } = player;
  const slots = player.slots ?? SLOT_RULES;
  const never = new Set(player.excluded);
  /** What decks are ordered by: the score, shifted towards what the player finds important. */
  const wish = (metrics: DeckMetrics) => preference(metrics, player.priorities);
  const mostWish = mostPreference(player.priorities);
  const worth = ({ metrics }: BuiltDeck) => metrics.score + wish(metrics);
  const played = (cards: readonly CardId[]) => engine.played(cards) > 0;
  const unwanted = (cards: readonly CardId[], locked?: ReadonlySet<CardId>) =>
    cards.reduce((n, id) => n + (never.has(id) && !locked?.has(id) ? 1 : 0), 0);

  /** `keep` holds forms that stay as they are, when the player has them. */
  const arrange = (cards: readonly CardId[], keep?: Deck["forms"]) => engine.arrange(cards, collection, slots, keep);
  /** The numbers of a deck exactly as it is, without choosing other forms. */
  const measure = (deck: Deck): BuiltDeck => ({ deck, metrics: engine.metrics(deck, collection) });
  /** The same, but as if all models agree: much faster, and never lower than the real score and confidence. */
  const atBest = (deck: Deck): BuiltDeck => ({ deck, metrics: engine.atBest(deck, collection) });
  const build = (cards: readonly CardId[], keep?: Deck["forms"]): BuiltDeck | null => {
    const deck = arrange(cards, keep);
    return deck && measure(deck);
  };
  const valid = (cards: readonly CardId[], excluded?: ReadonlySet<CardId>) =>
    isValidSet(cards, { catalog, collection, slots, excluded, played });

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
      .filter((c) => c.level >= floor && !excluded?.has(c.id) && !never.has(c.id))
      .map((c) => c.id)
      .sort((a, b) => a - b);
  }

  let owned: Suggestion[] | null = null;
  /** The popular decks the player can make, in the forms they have. A card the player never wants is only there when it is locked. */
  function popularDecks(excluded?: ReadonlySet<CardId>, locked?: ReadonlySet<CardId>): Suggestion[] {
    owned ??= engine.metaDecks.flatMap(({ meta }) => {
      const built = valid(meta.cards) ? build(meta.cards, meta.forms) : null;
      return built ? [{ ...built, name: meta.name, experimental: false }] : [];
    });
    return owned.filter(({ deck: { cards } }) => !unwanted(cards, locked) && !cards.some((id) => excluded?.has(id)));
  }
  /** Decks with a card that is far too low only count when there are no others. */
  function upToLevel<T extends BuiltDeck>(decks: readonly T[], locked: ReadonlySet<CardId>): readonly T[] {
    const ready = decks.filter(({ deck }) => !deck.cards.some((id) => tooLow(id, deckFloor) && !locked.has(id)));
    return ready.length ? ready : decks;
  }

  interface Change {
    pool: readonly CardId[];
    locked?: ReadonlySet<CardId>;
    excluded?: ReadonlySet<CardId>;
    maxSwaps?: number;
    /** null for decks that are not allowed. Never lower for the same deck with a higher score or confidence. */
    value: (built: BuiltDeck) => number | null;
    /** What `value` can be at most, for skipping the figures of a deck that cannot win anyway. */
    ceiling?: (deck: Deck) => number;
    allow?: (cards: readonly CardId[]) => boolean;
  }
  /** The best deck to change another one into: by swaps, or straight to a popular deck when only those may come out. */
  const change = (start: readonly CardId[], options: Change) => (player.popular ? nearby : climb)(start, options);

  /** The best popular deck within the swaps that are allowed. */
  function nearby(start: readonly CardId[], { pool, locked, excluded, maxSwaps = DECK_SIZE, value, allow }: Change): BuiltDeck | null {
    const usable = new Set([...pool, ...start]);
    let best: { built: BuiltDeck; value: number } | null = null;
    for (const { deck, metrics } of popularDecks(excluded, locked)) {
      const { cards } = deck;
      if (cards.some((id) => !usable.has(id)) || sharedCards(start, cards) < DECK_SIZE - maxSwaps || allow?.(cards) === false) continue;
      if ([...(locked ?? [])].some((id) => start.includes(id) && !cards.includes(id))) continue;
      const found = value({ deck, metrics });
      if (found !== null && found > (best?.value ?? -Infinity)) best = { built: { deck, metrics }, value: found };
    }
    return best && best.built;
  }

  /** Keeps making the best single swap until nothing improves. */
  function climb(start: readonly CardId[], options: Change): BuiltDeck | null {
    // Every card the player excluded costs more than anything else can gain, so those go first.
    const valueOf = (built: BuiltDeck) => {
      const value = options.value(built);
      return value === null ? null : value - 1000 * unwanted(built.deck.cards, options.locked);
    };
    let current = build(start);
    let best = current ? (valueOf(current) ?? -Infinity) : -Infinity;
    let cards = [...start];
    for (let step = 0; step < (options.maxSwaps ?? 12); step++) {
      let next: { cards: CardId[]; built: BuiltDeck; value: number } | null = null;
      for (let i = 0; i < cards.length; i++) {
        if (options.locked?.has(cards[i]!)) continue;
        for (const id of options.pool) {
          if (cards.includes(id)) continue;
          const trial = cards.with(i, id);
          if (!valid(trial, options.excluded) || options.allow?.(trial) === false) continue;
          const deck = arrange(trial);
          if (!deck) continue;
          // Nearly every deck falls short of the best one so far, and that can be seen without its exact figures.
          const most = options.ceiling ? options.ceiling(deck) : valueOf(atBest(deck));
          if (most === null || most <= (next?.value ?? best)) continue;
          const built = measure(deck);
          const value = valueOf(built);
          if (value !== null && value > (next?.value ?? best) + 1e-9)
            next = { cards: trial, built, value };
        }
      }
      if (!next) break;
      ({ cards, built: current, value: best } = next);
    }
    return best === -Infinity || !current || unwanted(current.deck.cards, options.locked) ? null : current;
  }

  /** The best few that differ enough from each other. */
  function pickDifferent<T extends BuiltDeck>(list: readonly T[], value: (built: T) => number, shared: number, most = ANSWERS): T[] {
    const picked: T[] = [];
    for (const { built } of list.map((built) => ({ built, value: value(built) })).sort((a, b) => b.value - a.value))
      if (picked.length < most && picked.every((p) => sharedCards(p.deck.cards, built.deck.cards) <= shared)) picked.push(built);
    return picked;
  }

  /** Many popular decks have a twin with one other card. Of those, the one that most people play. */
  function mostPlayed<T extends BuiltDeck>(built: T, among: readonly T[], value: (built: T) => number): T {
    const enough = value(built) - CLEARLY_BETTER;
    return among
      .filter(({ deck }) => sharedCards(deck.cards, built.deck.cards) === DECK_SIZE - 1)
      .reduce((best, twin) => (engine.played(twin.deck.cards) > engine.played(best.deck.cards) && value(twin) >= enough ? twin : best), built);
  }

  function randomDeck(from: readonly CardId[], locked: readonly CardId[], random: () => number, excluded?: ReadonlySet<CardId>): CardId[] | null {
    const pick = (ids: readonly CardId[]) => ids[Math.floor(random() * ids.length)];
    const withRole = (...roles: string[]) =>
      from.filter((id) => catalog.get(id)?.roles.some((r) => roles.includes(r)));
    // What the given cards already bring does not have to take up another place.
    const has = (...roles: string[]) => locked.filter((id) => catalog.get(id)?.roles.some((r) => roles.includes(r))).length;
    const needs = [
      ...(has("win-condition") ? [] : [withRole("win-condition")]),
      ...(has("small-spell", "big-spell") ? [] : [withRole("small-spell", "big-spell")]),
      ...Array.from({ length: Math.max(0, MIN_ANTI_AIR - has("anti-air")) }, () => withRole("anti-air")),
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

  /** What the player finds important may never lead to a deck that is too weak to suggest. */
  const worthPlaying = (built: BuiltDeck, cost = 10) => worth(built) - cost * Math.max(0, MIN_WIN_RATE - built.metrics.evenWinRate);

  /** The known decks that `recommend` begins with, and what it needs to go on from there. */
  function strongest(excluded?: ReadonlySet<CardId>) {
    const decks: Suggestion[] = [];
    const different = (cards: readonly CardId[], shared = MAX_SHARED_CARDS) =>
      decks.every((d) => sharedCards(d.deck.cards, cards) <= shared);

    const good = popularDecks(excluded)
      .filter((d) => d.metrics.evenWinRate >= MIN_WIN_RATE)
      .map((built) => ({ built, low: built.deck.cards.filter((id) => tooLow(id, deckFloor)).length }))
      .sort((a, b) => a.low - b.low || worth(b.built) - worth(a.built));
    const take = (list: typeof good, most: number, shared?: number) => {
      const among = list.map((d) => d.built);
      for (const built of among) {
        if (decks.length >= most) break;
        if (!different(built.deck.cards, shared)) continue;
        const twin = mostPlayed(built, among, worth);
        decks.push(different(twin.deck.cards, shared) ? twin : built);
      }
    };
    take(good.filter((d) => !d.low), player.popular ? MOST_DECKS : ENOUGH_DECKS);
    return {
      decks,
      fillUp: () => take(good.filter((d) => d.low), ENOUGH_DECKS),
      takeAll: () => take(good, Infinity, SHARED_IN_LIST),
    };
  }
  /** What `recommend` begins with. This takes no time, so it can be shown while the rest is worked out. */
  const known = (): Suggestion[] => strongest().decks;
  /** Every known deck worth playing: those `recommend` begins with, then the rest, best first. Decks with cards that are too low come last. */
  function allKnown(): Suggestion[] {
    const { decks, takeAll } = strongest();
    takeAll();
    return decks;
  }

  /**
   * New decks from the player's cards that really differ from each other and from the `shown` ones.
   * Fewer than asked for when no other deck is good enough.
   */
  function invent(shown: readonly (readonly CardId[])[], count: number, random: () => number, excluded?: ReadonlySet<CardId>): Suggestion[] {
    const from = pool(excluded, deckFloor);
    const made: Suggestion[] = [];
    const different = (cards: readonly CardId[]) => [...shown, ...made.map((d) => d.deck.cards)].every((other) => sharedCards(other, cards) <= MAX_SHARED_CARDS);
    for (let n = 0; n < count; n++) {
      let best: BuiltDeck | null = null;
      for (let start = 0; start < 5; start++) {
        const first = randomDeck(from, [], random, excluded);
        const found =
          first &&
          climb(first, {
            pool: from,
            excluded,
            allow: different,
            value: (b) => (b.metrics.exactGames || !different(b.deck.cards) ? null : worthPlaying(b)),
          });
        if (found && worthPlaying(found) > (best ? worthPlaying(best) : -Infinity)) best = found;
      }
      if (best && best.metrics.evenWinRate >= MIN_WIN_RATE) made.push({ ...best, name: null, experimental: true });
    }
    return made;
  }
  /** Repeatable, and different for every list of decks that are there already. */
  const randomFor = (cards: readonly CardId[], salt: number) => seededRandom(cards.reduce((n, id) => (Math.imul(n, 31) + id) | 0, salt));
  /** A few more new decks, for a player who already has the `shown` ones to choose from. */
  const moreNew = (shown: readonly (readonly CardId[])[]): Suggestion[] => invent(shown, MORE_NEW, randomFor(shown.flat(), 19));

  /**
   * Up to five different decks: known strong ones first, then own ideas, unless
   * the player only wants popular decks. Decks that need upgrades only fill up
   * when hardly anything can be played now.
   */
  function recommend(excluded?: ReadonlySet<CardId>): { decks: Suggestion[]; notes: string[] } {
    const { decks, fillUp } = strongest(excluded);
    const notes: string[] = [];
    if (decks.length < ENOUGH_DECKS)
      notes.push(
        `${["No known decks fit", "Only 1 known deck fits"][decks.length] ?? `Only ${decks.length} known decks fit`} your collection. Known decks need cards you own that are not far behind your best cards in level${never.size ? " and did not exclude" : ""}, a predicted win rate of at least ${MIN_WIN_RATE}%, and at least 3 different cards.${player.popular ? " Choose All decks to also get decks that the app puts together from your cards." : ""}`,
      );

    if (!player.popular) {
      const known = decks.length;
      decks.push(...invent(decks.map((d) => d.deck.cards), 2, randomFor(pool(excluded, deckFloor), 7), excluded));
      if (decks.length - known < 2)
        notes.push("Your collection does not have enough usable cards for two new decks that are different and good enough.");
    }
    const ready = decks.length;
    fillUp();
    if (decks.length > ready) notes.push("Some decks need upgrades first. Each of them says which cards are too low.");
    return { decks, notes };
  }

  type Idea = BuiltDeck & { basedOn: string | null };
  type Failure = { failure: BuildFailure; cards: CardId[] };

  /** Works out an idea: starts from the known deck that needs the fewest changes. */
  function buildAround(options: BuildOptions): Idea | Failure {
    const found = ideasAround(options);
    return "failure" in found ? found : found[0]!;
  }

  /** Why no deck with exactly these cards can be made, if that is clear beforehand. */
  function refuse(locked: readonly CardId[], excluded?: ReadonlySet<CardId>): Failure | null {
    if (locked.length > DECK_SIZE) return { failure: "too-many-cards", cards: [...locked] };
    const missing = locked.filter((id) => !collection.has(id));
    if (missing.length) return { failure: "not-owned", cards: missing };
    const banned = locked.filter((id) => excluded?.has(id));
    if (banned.length) return { failure: "locked-excluded", cards: banned };
    const strange = locked.filter((id) => !catalog.get(id)?.roles.length);
    return strange.length ? { failure: "no-role", cards: strange } : null;
  }

  /** Valid decks with the given cards, best first. Never empty. */
  function ideasAround(options: BuildOptions): Idea[] | Failure {
    const { excluded, style } = options;
    const locked = [...new Set(options.locked ?? [])];
    const refused = refuse(locked, excluded);
    if (refused) return refused;
    if (player.popular) {
      const given = new Set(locked);
      const value = ({ deck, metrics }: BuiltDeck) => worth({ deck, metrics }) + (style ? styleFit(engine, deck.cards, metrics, style) : 0);
      const found = upToLevel(popularDecks(excluded, given).filter(({ deck }) => locked.every((id) => deck.cards.includes(id))), given);
      if (!found.length) return { failure: "not-popular", cards: locked };
      return found.map((d) => ({ d, value: value(d) })).sort((a, b) => b.value - a.value).map(({ d: { deck, metrics, name } }) => ({ deck, metrics, basedOn: name }));
    }

    const from = pool(excluded, deckFloor);
    const closest = (target: CardId, options: readonly CardId[]) =>
      options.reduce<CardId | undefined>(
        (best, id) =>
          best === undefined || engine.similarity(id, target) > engine.similarity(best, target) ? id : best,
        undefined,
      );

    const ideas = new Map<string, Idea & { value: number }>();
    const consider = (cards: CardId[], basedOn: string | null, kept: number) => {
      if (!valid(cards, excluded) || unwanted(cards, new Set(locked))) return;
      const built = build(cards);
      if (!built) return;
      const value = worth(built) + kept + (style ? styleFit(engine, cards, built.metrics, style) : 0);
      const key = cards.toSorted((a, b) => a - b).join();
      if (value > (ideas.get(key)?.value ?? -Infinity)) ideas.set(key, { ...built, basedOn, value });
    };

    for (const { meta } of engine.metaDecks) {
      const cards = [...meta.cards];
      for (const id of locked) {
        if (cards.includes(id)) continue;
        const out = closest(id, cards.filter((c) => !locked.includes(c)));
        if (out !== undefined) cards[cards.indexOf(out)] = id;
      }
      for (const id of [...cards]) {
        if (locked.includes(id) || (collection.has(id) && !tooLow(id, deckFloor) && !excluded?.has(id) && !never.has(id))) continue;
        const replacement = closest(id, from.filter((c) => !cards.includes(c)));
        if (replacement !== undefined) cards[cards.indexOf(id)] = replacement;
      }
      const kept = sharedCards(cards, meta.cards);
      consider(cards, kept >= 5 ? meta.name : null, kept);
    }
    if (!ideas.size) {
      const random = seededRandom(locked.reduce((n, id) => (Math.imul(n, 31) + id) | 0, 11));
      for (let i = 0; i < 40; i++) {
        const cards = randomDeck(from, locked, random, excluded);
        if (cards) consider(cards, null, 0);
      }
    }
    if (!ideas.size) return { failure: "no-valid-deck", cards: locked };
    return [...ideas.values()].sort((a, b) => b.value - a.value).map(({ deck, metrics, basedOn }) => ({ deck, metrics, basedOn }));
  }

  /** Known decks carry their name; anything else was put together by the app. */
  function suggestion(built: BuiltDeck): Suggestion {
    const known = engine.metaDecks.find(({ meta }) => sharedCards(meta.cards, built.deck.cards) === DECK_SIZE);
    return { deck: built.deck, metrics: built.metrics, name: known?.meta.name ?? null, experimental: !known };
  }

  /** Up to three ways to fill a deck of 1 to 7 cards. The cards that are there all stay. */
  function finish(cards: readonly CardId[]): { decks: Suggestion[] } | Failure {
    const refused = refuse(cards);
    if (refused) return refused;
    const gaps = DECK_SIZE - cards.length;
    const from = pool(undefined, deckFloor).filter((id) => !cards.includes(id));
    const found = new Map<string, BuiltDeck>();
    const add = (built: BuiltDeck | null) => built && found.set(built.deck.cards.toSorted((a, b) => a - b).join(), built);
    const shared = DECK_SIZE - Math.min(ANSWERS, gaps);
    const choose = () => pickDifferent([...found.values()], worthPlaying, shared);
    if (player.popular) {
      const known = ideasAround({ locked: cards });
      if ("failure" in known) return known;
      const picked: Idea[] = [];
      for (const built of pickDifferent(known, worthPlaying, shared, known.length)) {
        const twin = mostPlayed(built, known, worthPlaying);
        const fits = (d: BuiltDeck) => picked.every((p) => sharedCards(p.deck.cards, d.deck.cards) <= shared);
        if (picked.length < ANSWERS && (fits(twin) || fits(built))) picked.push(fits(twin) ? twin : built);
      }
      return { decks: picked.map(suggestion) };
    }
    const fill = (current: readonly CardId[], next: number) => {
      if (current.length === DECK_SIZE) return void (valid(current) && add(build(current)));
      for (let i = next; i < from.length; i++) fill([...current, from[i]!], i + 1);
    };
    // One or two cards can all be tried; for more, improve the best few ideas.
    if (gaps <= 2) fill(cards, 0);
    else {
      const start = ideasAround({ locked: cards });
      if ("failure" in start) return start;
      const ideas = pickDifferent(start, worth, DECK_SIZE - 2, 5);
      const improve = (idea: BuiltDeck, value: (built: BuiltDeck) => number) =>
        add(climb(idea.deck.cards, { pool: from, locked: new Set(cards), maxSwaps: 6, value }));
      for (const idea of ideas) improve(idea, worthPlaying);
      // They often end up at the same deck, so look for others that really differ from it.
      for (let picked = choose(); picked.length && picked.length < ANSWERS; ) {
        const same = (built: BuiltDeck) => picked.reduce((n, p) => n + Math.max(0, sharedCards(p.deck.cards, built.deck.cards) - shared), 0);
        for (const idea of ideas.slice(0, 2)) improve(idea, (built) => worthPlaying(built) - 100 * same(built));
        const more = choose();
        if (more.length <= picked.length) break;
        picked = more;
      }
    }
    if (!found.size) return { failure: "no-valid-deck", cards: [...cards] };
    return { decks: choose().map(suggestion) };
  }

  /**
   * For every card in a deck the best card to put in its place. The rest of the
   * deck stays as the player made it, also when it holds cards that are not owned.
   */
  function swaps(deck: Deck): TestedSwap[] {
    const base = measure(deck);
    const from = pool().filter((id) => !deck.cards.includes(id));
    return deck.cards
      .flatMap((out, i): (TestedSwap & { value: number })[] => {
        let best: (TestedSwap & { value: number }) | null = null;
        for (const id of from) {
          const cards = deck.cards.with(i, id);
          const built = isValidSet(cards, { catalog, slots, played }) ? build(cards, deck.forms) : null;
          const value = built ? worth(built) : -Infinity;
          if (built && value > (best?.value ?? -Infinity))
            best = { out, in: id, built, scoreChange: built.metrics.score - base.metrics.score, value };
        }
        return best ? [best] : [];
      })
      // A card the player excluded is the first one to go.
      .sort((a, b) => Number(never.has(b.out)) - Number(never.has(a.out)) || b.value - a.value)
      .map(({ out, in: into, built, scoreChange }) => ({ out, in: into, built, scoreChange }));
  }

  /** Up to three decks from the player's cards that should do best against the given decks. */
  function counter(rivals: readonly Deck[]): Counter[] {
    if (!rivals.length) return [];
    const against = engine.against(rivals);
    // The uncertainty of a deck costs as much here as in its normal score.
    const value = (built: BuiltDeck) => against(built.deck, collection).mean - built.metrics.winRate + worthPlaying(built);
    const known = popularDecks().filter(({ deck }) => !deck.cards.some((id) => tooLow(id, deckFloor)));
    const from = pool(undefined, deckFloor);
    const random = seededRandom(rivals.flatMap((d) => d.cards).reduce((n, id) => (Math.imul(n, 31) + id) | 0, 13));
    const starts = player.popular
      ? []
      : [
          ...pickDifferent(known, value, MAX_SHARED_CARDS).map((d) => d.deck.cards),
          ...Array.from({ length: 2 }, () => randomDeck(from, [], random)),
        ];
    const climbed = starts.flatMap((cards) => (cards && climb(cards, { pool: from, maxSwaps: 8, value })) || []);
    return pickDifferent([...known, ...climbed].filter((b) => b.metrics.evenWinRate >= MIN_WIN_RATE), value, MAX_SHARED_CARDS).map((built) => ({
      ...suggestion(built),
      ...against(built.deck, collection),
    }));
  }

  /**
   * Decks without a shared card, four of them for a Clan War, or what the collection lacks for that.
   * With only popular decks there may be fewer.
   */
  function war(count: number = WAR_DECKS): { decks: Suggestion[] } | { short: Shortage[]; withoutExcluded: boolean } {
    const all = playableCards.map((c) => c.id);
    const allowed = all.filter((id) => !never.has(id));
    const short = shortages(allowed, count, catalog, slots);
    if (short.length && !player.popular) return { short, withoutExcluded: !shortages(all, count, catalog, slots).length };
    /** A card that is too low costs what it lacks compared with the player's best cards. */
    const behind = (id: CardId) => (tooLow(id) ? swapFloor + LEVEL_GAP - collection.get(id)!.level : 0);
    const strength = (id: CardId) => engine.model.members.reduce((n, m) => n + m.share * (m.cards[id] ?? 0), 0);
    const value = (built: BuiltDeck) => {
      const { exactGames, similarGames, levelsIncluded } = built.metrics;
      const proven = exactGames ? PROVEN_DECK : similarGames ? PROVEN_DECK / 2 : 0;
      // Each card can be used once, so a weak one still beats one full of cards that are too low.
      const lowCost = levelsIncluded ? 0 : LOW_LEVEL_COST;
      return worthPlaying(built, 1) + proven - lowCost * built.deck.cards.reduce((n, id) => n + behind(id), 0);
    };
    if (player.popular) return { decks: mostApart(popularDecks(), count, value) };
    const decks = warDecks({
      count,
      catalog,
      slots,
      cards: allowed.toSorted((a, b) => behind(a) - behind(b) || strength(b) - strength(a) || a - b),
      known: popularDecks().filter(({ deck }) => !deck.cards.some((id) => tooLow(id))),
      arrange,
      measure,
      atBest,
      valid,
      value,
      climb: (start, from, value) => climb(start, { pool: from, maxSwaps: 8, value }),
    });
    return { decks: (decks ?? []).map(suggestion) };
  }

  /** Decks to begin a 2v2 team with, each good by itself: known ones and a few new ones. Empty when no deck is possible. */
  function starts(): BuiltDeck[] {
    const from = pool(undefined, deckFloor);
    const random = seededRandom(from.reduce((n, id) => (Math.imul(n, 31) + id) | 0, 17));
    const own = Array.from({ length: player.popular ? 0 : 4 }, () => {
      const cards = randomDeck(from, [], random);
      return (cards && climb(cards, { pool: from, value: worthPlaying })) || [];
    }).flat();
    return [...pickDifferent(popularDecks(), worthPlaying, MAX_SHARED_CARDS, 6), ...own];
  }
  /** Keeps making the best swap in a deck, by whatever `value` says, which is never above `ceiling`. Forms that are there may change. */
  const refine = (built: BuiltDeck, value: (built: BuiltDeck) => number, ceiling: (deck: Deck) => number): BuiltDeck | null => {
    const better = change(built.deck.cards, { pool: pool(undefined, deckFloor), maxSwaps: 8, value, ceiling });
    return better && value(better) > value(built) ? better : null;
  };

  /**
   * What one level more on one card does for the given decks, most useful first.
   * Between equals the lowest card goes first: that upgrade usually costs least.
   * null when nobody knows what a level is worth.
   */
  function upgrades(decks: readonly Deck[]): Upgrade[] | null {
    if (engine.model.levelWeight === null) return null;
    return [...new Set(decks.flatMap((d) => d.cards))]
      .flatMap((card): Upgrade[] => {
        const level = collection.get(card)?.level;
        if (!level || level >= MAX_GAME_LEVEL) return [];
        const holds = (d: Deck) => d.cards.includes(card);
        const each = decks.map((d) => (holds(d) ? engine.levelGain(d, card, collection)! : 0));
        return [{ card, level, used: decks.filter(holds).length, each, mean: each.reduce((a, b) => a + b, 0) / decks.length }];
      })
      // Hundredths of a point are no reason to prefer one card.
      .sort((a, b) => Math.round(b.mean * 10) - Math.round(a.mean * 10) || a.level - b.level || a.card - b.card);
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
      const found = change(base.deck.cards, {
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
    const found = change(base.deck.cards, {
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
    const wanted = new Set(options.locked);
    const excluded = new Set([...(options.excluded ?? []), ...remove, ...base.deck.cards.filter((id) => never.has(id) && !wanted.has(id))]);
    const from = pool(excluded);
    const keep = (options.locked ?? []).filter((id) => !excluded.has(id));
    const cards = base.deck.cards.filter((id) => !excluded.has(id));
    if (player.popular) {
      const close = (built: BuiltDeck) => built.metrics.score + 10 * sharedCards(built.deck.cards, cards);
      const known = nearby(cards, { pool: from, locked: new Set(keep), excluded, maxSwaps: Math.max(3, DECK_SIZE - cards.length), value: close });
      const other = known ?? buildAround({ locked: keep, excluded });
      return "failure" in other ? null : other;
    }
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

  return { owns: (id: CardId) => collection.has(id), build, measure, pool, tooLow: (id: CardId) => tooLow(id), known, recommend, allKnown, moreNew, buildAround, improve, cheaper, without, bestReplacement, finish, swaps, counter, war, starts, refine, wish, mostWish, upgrades };
}

export type Search = ReturnType<typeof createSearch>;
