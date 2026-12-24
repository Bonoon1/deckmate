import {
  DECK_SIZE,
  MAX_GAME_LEVEL,
  SIMILAR_DECK_CARDS,
  SLOT_RULES,
  type SlotRule,
} from "../config/deck-rules.ts";
import { buildCatalog } from "./levels.ts";
import type { GameMode } from "./baseline.ts";
import { compileField, compileTeams, formKey, forMode, levelLead, levelWorth, pairTable, predict, type Levels } from "./model.ts";
import { arrangeDeck, formsInSlots } from "./slots.ts";
import { checkDeck, countRole } from "./validate.ts";
import type {
  ApiCard,
  CardId,
  Collection,
  Deck,
  DeckMetrics,
  Matchup,
  MetaDeck,
  ModelFile,
  Rarity,
  Role,
  RoleTable,
  Swap,
  Team,
  Weakness,
} from "./types.ts";

/** Points taken off the score when nothing is known about a deck. */
export const UNCERTAINTY_PENALTY = 12;
/** From this many games a card pair counts as known, unless the model says otherwise. */
const KNOWN_PAIR_GAMES = 100;
/** Data counts as complete from about this many games. */
const FULL_DATA_GAMES = 2000;
/** Win rate spread in points at which the models count as fully disagreeing. */
const FULL_DISAGREEMENT = 6;
/** Decks are scored against this many of the most played decks. */
const FIELD_SIZE = 60;

const RARITY_EASE: Record<Rarity, number> = {
  common: 100,
  rare: 85,
  epic: 60,
  legendary: 40,
  champion: 20,
};

const clamp = (x: number) => Math.min(100, Math.max(0, x));
export const sharedCards = (a: readonly CardId[], b: readonly CardId[]) =>
  a.reduce((n, id) => n + (b.includes(id) ? 1 : 0), 0);

export interface EngineData {
  cards: readonly ApiCard[];
  roles: RoleTable;
  model: ModelFile;
  /** Which mode the figures are for. Without it, Trophy Road. */
  mode?: GameMode;
  metaDecks: readonly MetaDeck[];
  /** The decks this player meets, which every deck is scored against. Without them, the known decks. */
  field?: readonly MetaDeck[];
}

export type Engine = ReturnType<typeof createEngine>;
export type TeamScore = ReturnType<Engine["teams"]>;

export function createEngine(data: EngineData) {
  const { mode = "ladder" } = data;
  const inMode = new Map<GameMode, ModelFile>();
  const modelIn = (mode: GameMode) => {
    const model = inMode.get(mode) ?? forMode(data.model, mode);
    inMode.set(mode, model);
    return model;
  };
  const model = modelIn(mode);
  const catalog = new Map(buildCatalog(data.cards, data.roles));

  const formGames = new Map<string, number>();
  for (const { forms, games } of data.metaDecks)
    for (const [id, form] of Object.entries(forms ?? {})) {
      formGames.set(formKey(Number(id), form), (formGames.get(formKey(Number(id), form)) ?? 0) + games);
      // A form that was played exists, also when the card list does not know it yet.
      const card = catalog.get(Number(id));
      if (card && !card.forms.includes(form)) catalog.set(card.id, { ...card, forms: [...card.forms, form].sort() });
    }
  const mostGames = Math.max(1, ...formGames.values());
  /** Popularity only breaks ties between forms the model has no opinion on. */
  const formValue = (id: CardId, form: "evolution" | "hero") =>
    model.members.reduce((n, m) => n + m.share * (m.forms?.[formKey(id, form)] ?? 0), 0) +
    (0.001 * (formGames.get(formKey(id, form)) ?? 0)) / mostGames;

  const arrange = (
    cards: readonly CardId[],
    collection?: Collection,
    slots: readonly SlotRule[] = SLOT_RULES,
    keep?: Deck["forms"],
  ) => arrangeDeck(cards, catalog, slots, { collection, formValue, keep });

  /**
   * A deck from a link. The link names no forms, but it lists the cards in slot
   * order, and that says which ones are played as an Evolution or Hero.
   */
  const arrangeLink = (cards: readonly CardId[], collection?: Collection, slots: readonly SlotRule[] = SLOT_RULES) => {
    const formsOf = (id: CardId) => (collection ? collection.get(id) : catalog.get(id))?.forms ?? [];
    return arrange(cards, collection, slots, formsInSlots(cards.map((id) => ({ id, forms: formsOf(id) })), slots));
  };

  /** Counted decks keep the forms they were really played in. */
  const ready = (decks: readonly MetaDeck[]) =>
    decks.flatMap((meta) => {
      const deck = meta.forms ? { cards: meta.cards, forms: meta.forms } : arrange(meta.cards);
      return deck ? [{ meta, deck }] : [];
    });
  const known = ready(data.metaDecks);
  const field = ready(data.field ?? data.metaDecks)
    .sort((a, b) => b.meta.games - a.meta.games)
    .slice(0, FIELD_SIZE);
  const scoreField = compileField(model, field);
  /** Card -> 1 for every known deck that holds it. */
  const holds = new Map<CardId, Uint8Array>();
  known.forEach(({ meta }, i) => {
    for (const id of meta.cards) {
      let row = holds.get(id);
      if (!row) holds.set(id, (row = new Uint8Array(known.length)));
      row[i] = 1;
    }
  });
  const shared = new Uint8Array(known.length);
  const pairGames = pairTable(model.support.pairs);

  function averageElixir(cards: readonly CardId[]) {
    const costs = cards.flatMap((id) => catalog.get(id)?.elixir ?? []);
    return costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : 0;
  }

  /** Elixir needed to get back to the same card: the four cheapest cards. */
  function cycle(cards: readonly CardId[]) {
    return cards
      .flatMap((id) => catalog.get(id)?.elixir ?? [])
      .sort((a, b) => a - b)
      .slice(0, 4)
      .reduce((a, b) => a + b, 0);
  }

  function games(cards: readonly CardId[]) {
    shared.fill(0);
    for (const id of cards) {
      const row = holds.get(id);
      if (row) for (let i = 0; i < row.length; i++) shared[i]! += row[i]!;
    }
    let exact = 0;
    let wins = 0;
    let similar = 0;
    for (let i = 0; i < shared.length; i++) {
      if (shared[i]! < SIMILAR_DECK_CARDS) continue;
      const { meta } = known[i]!;
      if (shared[i] === DECK_SIZE) {
        exact += meta.games;
        wins += meta.wins;
      } else similar += meta.games;
    }
    return { exact, wins, similar };
  }

  function metrics(deck: Deck, collection?: Collection): DeckMetrics {
    const { cards } = deck;
    const result = scoreField(deck);
    const { exact, wins, similar } = games(cards);

    const seen = Math.log1p(exact + 0.25 * similar) / Math.log1p(FULL_DATA_GAMES);
    let knownPairs = 0;
    let pairs = 0;
    for (let i = 0; i < cards.length; i++)
      for (let j = i + 1; j < cards.length; j++) {
        pairs++;
        knownPairs += Math.min(1, pairGames(cards[i]!, cards[j]!) / (model.pairGames ?? KNOWN_PAIR_GAMES));
      }
    // One model cannot agree or disagree with anything, so it earns nothing here.
    const agreement =
      model.members.length > 1 ? 1 - Math.min(1, (result.disagreement * 100) / FULL_DISAGREEMENT) : 0;
    const confidence =
      100 * (0.4 * Math.min(1, seen) + 0.35 * (pairs ? knownPairs / pairs : 0) + 0.25 * agreement);

    const mean = (f: (id: CardId) => number) =>
      cards.length ? cards.reduce((n, id) => n + f(id), 0) / cards.length : 0;
    const prior = model.deckPriorGames;
    const winRate = prior ? (100 * (result.mean * prior + wins)) / (prior + exact) : result.mean * 100;
    return {
      winRate,
      cardsWinRate: result.mean * 100,
      levelsIncluded: false,
      exactGames: exact,
      exactWins: wins,
      similarGames: similar,
      averageElixir: averageElixir(cards),
      cycle: cycle(cards),
      consistency: clamp(100 - result.deviation * 500),
      confidence,
      attackDefence: mean((id) => catalog.get(id)?.lean ?? 50),
      f2p: mean((id) => {
        const ease = RARITY_EASE[catalog.get(id)?.rarity ?? "common"];
        if (!collection) return ease;
        const level = collection.get(id)?.level ?? 0;
        return (ease + (100 * level) / MAX_GAME_LEVEL) / 2;
      }),
      score: winRate - UNCERTAINTY_PENALTY * (1 - confidence / 100),
    };
  }

  /** Points of win rate a deck gains from one level more on this card, or null when nobody knows what a level does. */
  function levelGain(deck: Deck, card: CardId): number | null {
    const worth = levelWorth(model, card);
    // A higher level never hurts, whatever kind of players happened to have it.
    return worth === null ? null : (scoreField(deck, Math.max(0, worth)).mean - scoreField(deck).mean) * 100;
  }

  /** Known decks, hardest first. */
  function matchups(deck: Deck): Matchup[] {
    const { each } = scoreField(deck);
    return field
      .map((f, i) => ({ name: f.meta.name, deck: f.deck, winRate: each[i]! * 100 }))
      .sort((a, b) => a.winRate - b.winRate);
  }

  /** Scores decks against these decks only, each counting the same. All chances are 0-100. */
  function against(rivals: readonly Deck[]) {
    const score = compileField(model, rivals.map((deck) => ({ deck, meta: { name: "", cards: [], games: 1, wins: 0 } })));
    return (deck: Deck) => {
      const { each, mean } = score(deck);
      return { each: each.map((p) => p * 100), mean: mean * 100 };
    };
  }

  /** Scores teams of two against these teams, each counting the same. */
  function teams(rivals: readonly Team[]) {
    return {
      /** Log-odds of one deck against each team, whoever its partner is. The average of two decks is what they do together. */
      lead: compileTeams(model, rivals),
      /** 0-100, for two decks together. */
      chance(a: Float64Array, b: Float64Array): number {
        let sum = 0;
        for (let i = 0; i < a.length; i++) sum += 1 / (1 + Math.exp(-(a[i]! + b[i]!) / 2));
        return (100 * sum) / a.length;
      },
    };
  }

  function weaknesses(deck: Deck): Weakness[] {
    const { cards } = deck;
    const count = (role: Role) => countRole(cards, role, catalog);
    const m = metrics(deck);
    const found: Weakness[] = [];
    for (const hard of matchups(deck).slice(0, 2))
      if (hard.winRate < 48) found.push({ code: "bad-matchup", matchup: hard.name, value: hard.winRate });
    if (count("anti-air") <= 2) found.push({ code: "few-anti-air", value: count("anti-air") });
    if (!count("building")) found.push({ code: "no-building" });
    if (!count("small-spell")) found.push({ code: "no-small-spell" });
    if (!count("big-spell")) found.push({ code: "no-big-spell" });
    if (!count("splash")) found.push({ code: "no-splash" });
    if (!count("tank-killer")) found.push({ code: "no-tank-killer" });
    if (m.averageElixir >= 4.2) found.push({ code: "expensive", value: m.averageElixir });
    if (m.attackDefence >= 65) found.push({ code: "attack-heavy", value: m.attackDefence });
    if (m.attackDefence <= 35) found.push({ code: "defence-heavy", value: m.attackDefence });
    if (m.confidence < 45) found.push({ code: "uncertain", value: m.confidence });
    return found;
  }

  /** Lists what changed between two decks and why each swap helps. */
  function explainSwaps(from: Deck, to: Deck): Swap[] {
    const out = from.cards.filter((id) => !to.cards.includes(id));
    const added = to.cards.filter((id) => !from.cards.includes(id));
    const before = scoreField(from).each;
    // Pair each new card with the removed card it resembles most.
    return added.map((id): Swap => {
      const old = [...out].sort((a, b) => similarity(b, id) - similarity(a, id))[0] ?? id;
      out.splice(out.indexOf(old), 1);
      const addsRole = catalog
        .get(id)
        ?.roles.find((role) => countRole(from.cards, role, catalog) === 0);
      const cards = from.cards.map((c) => (c === old ? id : c));
      const form = to.forms[id];
      const swapped = { cards, forms: { ...from.forms, ...(form ? { [id]: form } : {}) } };
      let best = -1;
      let gain = 0;
      scoreField(swapped).each.forEach((p, i) => {
        const g = (p - before[i]!) * 100;
        if (g > gain) [best, gain] = [i, g];
      });
      return {
        out: old,
        in: id,
        addsRole,
        ...(best >= 0 && gain >= 0.5
          ? { bestAgainst: field[best]!.meta.name, bestAgainstGain: gain }
          : {}),
      };
    });
  }

  /** 0-1: how alike two cards are in role, cost and playing style. */
  function similarity(a: CardId, b: CardId): number {
    const x = catalog.get(a);
    const y = catalog.get(b);
    if (!x || !y) return 0;
    const all = new Set([...x.roles, ...y.roles]);
    const both = x.roles.filter((r) => y.roles.includes(r)).length;
    const cost = Math.abs((x.elixir ?? 3) - (y.elixir ?? 3)) / 8;
    return (
      0.6 * (all.size ? both / all.size : 0) +
      0.15 * (x.type === y.type ? 1 : 0) +
      0.15 * (1 - cost) +
      0.1 * (1 - Math.abs(x.lean - y.lean) / 100)
    );
  }

  return {
    catalog,
    model,
    /** Every known deck, not only the ones used for scoring. */
    metaDecks: known,
    /** The decks every score is worked out against. */
    field,
    arrange,
    arrangeLink,
    metrics,
    levelGain,
    matchups,
    against,
    teams,
    weaknesses,
    explainSwaps,
    similarity,
    check: (deck: Deck, options: { collection?: Collection; slots?: readonly SlotRule[]; excluded?: ReadonlySet<CardId> } = {}) =>
      checkDeck(deck, { catalog, slots: SLOT_RULES, ...options }),
    predict: (a: Deck, b: Deck) => predict(model, a, b) * 100,
    /** The same for a battle that was played: in its own mode, and with the levels both players had. */
    predictPlayed: (a: Deck, b: Deck, levels: readonly [Levels, Levels], played: GameMode) =>
      predict(modelIn(played), a, b, levelLead(data.model, ...levels, played)) * 100,
    cardName: (id: CardId) => catalog.get(id)?.name ?? `Card ${id}`,
  };
}
