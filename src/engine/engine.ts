import {
  DECK_SIZE,
  MAX_GAME_LEVEL,
  SIMILAR_DECK_CARDS,
  SLOT_RULES,
  type SlotRule,
} from "../config/deck-rules.ts";
import { popularity } from "./heights.ts";
import { buildCatalog } from "./levels.ts";
import { compileField, compileOutline, compileTeams, copiedEdge, formKey, forGroup, levelLead, levelWorth, pairTable, predict, type Levels, type Outline } from "./model.ts";
import { arrangeDeck, formsInSlots } from "./slots.ts";
import { checkDeck, countRole } from "./validate.ts";
import { compileCards } from "./win-conditions.ts";
import type {
  ApiCard,
  CardId,
  Collection,
  Deck,
  DeckMetrics,
  Group,
  Matchup,
  MetaDeck,
  ModelFile,
  Rarity,
  Role,
  RoleTable,
  Swap,
  Team,
  Weakness,
  WinConditionMatchup,
} from "./types.ts";

/** Points taken off the score when nothing is known about a deck. */
export const UNCERTAINTY_PENALTY = 12;
/** From this many games a card pair counts as known, unless the model says otherwise. */
const KNOWN_PAIR_GAMES = 100;
/** Data counts as complete from about this many games. */
const FULL_DATA_GAMES = 2000;
/** Win rate spread in points at which the models count as fully disagreeing. */
const FULL_DISAGREEMENT = 6;
/** Decks are scored against this many of the most played decks, next to a sample of all others. */
const FIELD_SIZE = 60;
/**
 * A search ends at the decks the model thinks too highly of. So of the lead over 50%
 * of a deck that is not one of the known ones, only this part counts (in log-odds).
 * Measured on 2026-12-25 by searching with a model of half the battles and judging with
 * one of the other half: 0.86 was left on Trophy Road, 0.59 in league 1 to 5 and 0.43 in
 * league 6 and 7, where decks differ less. A model of all battles goes wrong less, so in
 * Ranked it is a bit more here. On Trophy Road it is less, because no battle can tell how
 * a deck does that nobody plays.
 */
const OWN_TRUST: Record<Group, number> = { ladder: 0.75, ranked: 0.65, top: 0.5 };

/** The most and the least that levels did in the collected battles, in log-odds. Nobody knows what more would do. */
const MOST_LEAD = 1;
const LEAST_LEAD = -2;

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
  /** Which battles the figures are for. Without it, Trophy Road. */
  group?: Group;
  /** The average card level at which a deck gains or loses nothing by its levels. Without it, levels are left out. */
  normalLevel?: number | null;
  metaDecks: readonly MetaDeck[];
  /** The popular decks this player meets, which every deck is scored against. Without them, the known decks. */
  field?: readonly MetaDeck[];
  /** A sample of the other decks this player meets. They count in every win rate, but nobody knows them by name. */
  others?: readonly MetaDeck[];
  /** What is played at each height, the player's own first and then the nearest ones. Without it, the decks above. */
  heights?: readonly (readonly Omit<MetaDeck, "name">[])[];
}

export type Engine = ReturnType<typeof createEngine>;
export type TeamScore = ReturnType<Engine["teams"]>;

export function createEngine(data: EngineData) {
  const { group = "ladder", normalLevel = null } = data;
  const ownTrust = OWN_TRUST[group];
  const inGroup = new Map<Group, ModelFile>();
  const modelIn = (group: Group) => {
    const model = inGroup.get(group) ?? forGroup(data.model, group);
    inGroup.set(group, model);
    return model;
  };
  const model = modelIn(group);
  /** What one level more on a card does. A higher level never hurts, whatever kind of players happened to have it. */
  const worthOf = new Map<CardId, number>();
  const worth = (card: CardId) => {
    const found = worthOf.get(card) ?? Math.max(0, levelWorth(data.model, card, group) ?? 0);
    worthOf.set(card, found);
    return found;
  };
  const levelsCount = normalLevel !== null && model.levelWeight !== null;
  /** What the player's own levels add to a deck, in log-odds. A card they do not have counts as normal. */
  const ownLead = (cards: readonly CardId[], collection?: Collection) => {
    if (!collection || !levelsCount) return 0;
    const lead = cards.reduce((n, id) => n + ((collection.get(id)?.level ?? normalLevel) - normalLevel) * worth(id), 0);
    return Math.min(MOST_LEAD, Math.max(LEAST_LEAD, lead));
  };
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
  const formValues = { evolution: new Map<CardId, number>(), hero: new Map<CardId, number>() };
  /** Popularity only breaks ties between forms the model has no opinion on. */
  const formValue = (id: CardId, form: "evolution" | "hero") => {
    let value = formValues[form].get(id);
    if (value === undefined) {
      value =
        model.members.reduce((n, m) => n + m.share * (m.forms?.[formKey(id, form)] ?? 0), 0) +
        (0.001 * (formGames.get(formKey(id, form)) ?? 0)) / mostGames;
      formValues[form].set(id, value);
    }
    return value;
  };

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
  const deckKey = (cards: readonly CardId[]) => cards.toSorted((a, b) => a - b).join();
  const timesPlayed = new Map(known.map(({ meta }) => [deckKey(meta.cards), popularity(meta)]));
  /** How many people play a deck with exactly these cards; 0 for a deck that is not a popular one. */
  const played = (cards: readonly CardId[]) => timesPlayed.get(deckKey(cards)) ?? 0;
  const field = ready(data.field ?? data.metaDecks)
    .sort((a, b) => popularity(b.meta) - popularity(a.meta))
    .slice(0, FIELD_SIZE);
  // The popular decks come first, so a place in `field` is the same place in the results.
  const everyone = [...field, ...ready(data.others ?? [])];
  const scoreField = compileField(model, everyone);
  /** Per card the known decks that hold it: as a list, and as a 1 at the place of each. */
  const holds = new Map<CardId, { list: number[]; row: Uint8Array }>();
  known.forEach(({ meta }, i) => {
    for (const id of new Set(meta.cards)) {
      let held = holds.get(id);
      if (!held) holds.set(id, (held = { list: [], row: new Uint8Array(known.length) }));
      held.list.push(i);
      held.row[i] = 1;
    }
  });
  const nowhere = { list: [], row: new Uint8Array(known.length) };
  /** Which question a known deck was last looked at for, so none counts twice. */
  const looked = new Uint32Array(known.length);
  let question = 0;
  /** Only a model that was trained and tested has shown how far a search goes too far. */
  const doubts = model.trainedTo !== undefined;
  const careful = (odds: number) => (odds > 0 ? ownTrust * odds : odds);
  const trustIn = ({ exact }: { exact: number }) => (exact || !doubts ? undefined : careful);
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
    const held = cards.map((id) => holds.get(id) ?? nowhere).sort((a, b) => a.list.length - b.list.length);
    let exact = 0;
    let wins = 0;
    let similar = 0;
    question++;
    // A similar deck misses so few cards that it has at least one of these, the ones in the fewest decks.
    for (let k = 0; k <= held.length - SIMILAR_DECK_CARDS; k++)
      for (const i of held[k]!.list) {
        if (looked[i] === question) continue;
        looked[i] = question;
        let shared = 0;
        for (let c = 0; c < held.length; c++) shared += held[c]!.row[i]!;
        if (shared < SIMILAR_DECK_CARDS) continue;
        const { meta } = known[i]!;
        if (shared === DECK_SIZE) {
          exact += meta.games;
          wins += meta.wins;
        } else similar += meta.games;
      }
    return { exact, wins, similar };
  }

  function metrics(deck: Deck, collection?: Collection): DeckMetrics {
    const played = games(deck.cards);
    const result = scoreField(deck, ownLead(deck.cards, collection), trustIn(played));
    // One model cannot agree or disagree with anything, so it earns nothing here.
    const agreement = model.members.length > 1 ? 1 - Math.min(1, (result.disagreement * 100) / FULL_DISAGREEMENT) : 0;
    return figures(deck.cards, played, result, agreement, collection);
  }

  let outline: ReturnType<typeof compileOutline> | undefined;
  /**
   * The figures if all models would agree about the deck, for a search to tell quickly that a
   * deck cannot win. Score and confidence are never below those of `metrics`; the rest is the same.
   */
  function atBest(deck: Deck, collection?: Collection): DeckMetrics {
    outline ??= compileOutline(model, everyone);
    const played = games(deck.cards);
    const { mean, even, deviation } = outline(deck, ownLead(deck.cards, collection), trustIn(played));
    // A hair too high, so rounding never rules a deck out.
    const result = { mean: mean + 1e-9, even: even + 1e-9, deviation };
    return figures(deck.cards, played, result, model.members.length > 1 ? 1 : 0, collection);
  }

  /** `agreement` is how much the models agree, 0-1. */
  function figures(cards: readonly CardId[], { exact, wins, similar }: ReturnType<typeof games>, result: Outline, agreement: number, collection?: Collection): DeckMetrics {
    const seen = Math.log1p(exact + 0.25 * similar) / Math.log1p(FULL_DATA_GAMES);
    let knownPairs = 0;
    let pairs = 0;
    for (let i = 0; i < cards.length; i++)
      for (let j = i + 1; j < cards.length; j++) {
        pairs++;
        knownPairs += Math.min(1, pairGames(cards[i]!, cards[j]!) / (model.pairGames ?? KNOWN_PAIR_GAMES));
      }
    const confidence =
      100 * (0.4 * Math.min(1, seen) + 0.35 * (pairs ? knownPairs / pairs : 0) + 0.25 * agreement);

    const mean = (f: (id: CardId) => number) =>
      cards.length ? cards.reduce((n, id) => n + f(id), 0) / cards.length : 0;
    const prior = model.deckPriorGames;
    const winRate = prior ? (100 * (result.mean * prior + wins)) / (prior + exact) : result.mean * 100;
    return {
      winRate,
      evenWinRate: prior ? winRate : result.even * 100,
      cardsWinRate: result.mean * 100,
      levelsIncluded: !!collection && levelsCount,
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
  function levelGain(deck: Deck, card: CardId, collection?: Collection): number | null {
    if (model.levelWeight === null) return null;
    const lead = Math.min(ownLead(deck.cards, collection), MOST_LEAD - worth(card));
    const trust = trustIn(games(deck.cards));
    return (scoreField(deck, lead + worth(card), trust).mean - scoreField(deck, lead, trust).mean) * 100;
  }

  /** Known decks, most popular first. */
  function faced(deck: Deck, collection?: Collection) {
    const lead = ownLead(deck.cards, collection);
    const { each, believed, even } = scoreField(deck, lead, trustIn(games(deck.cards)));
    return { decks: field.map((f, i): Matchup => ({ name: f.meta.name, deck: f.deck, winRate: each[i]! * 100 })), lead: lead + believed, believed, even };
  }

  /** Known decks, hardest first. */
  const matchups = (deck: Deck, collection?: Collection): Matchup[] => faced(deck, collection).decks.sort((a, b) => a.winRate - b.winRate);

  /** The same figures for decks of the player's choice, in the order they came in. */
  function versus(deck: Deck, rivals: readonly Deck[], collection?: Collection): number[] {
    // Like every figure for a deck to play, this is about its cards and not about who plays it now.
    const lead = faced(deck, collection).lead - copiedEdge(model, deck);
    return rivals.map((rival) => predict(model, deck, rival, lead) * 100);
  }

  let scoreCards: ReturnType<typeof compileCards> | undefined;
  /** How a deck does against every win condition, hardest first. One that is too rare to say anything about is left out. */
  function winConditions(deck: Deck, collection?: Collection): WinConditionMatchup[] {
    // This takes a while and only one screen needs it, so it waits until someone asks.
    scoreCards ??= compileCards(
      model,
      data.heights?.length ? data.heights.map((decks) => ready(decks.map((d) => ({ ...d, name: "" })))) : [everyone],
      [...catalog.values()].filter((c) => c.roles.includes("win-condition")).map((c) => c.id),
    );
    const { decks, lead, believed, even } = faced(deck, collection);
    const equal = scoreCards(deck, believed);
    return scoreCards(deck, lead)
      .map(({ card, chance }, i) => ({ card, winRate: chance * 100, edge: (equal[i]!.chance - even) * 100, decks: decks.filter((d) => d.deck.cards.includes(card)) }))
      .sort((a, b) => a.winRate - b.winRate);
  }

  /** Scores decks against these decks only, each counting the same. All chances are 0-100. */
  function against(rivals: readonly Deck[]) {
    const score = compileField(model, rivals.map((deck) => ({ deck, meta: { name: "", cards: [], games: 1, wins: 0 } })));
    return (deck: Deck, collection?: Collection) => {
      const { each, mean } = score(deck, ownLead(deck.cards, collection), trustIn(games(deck.cards)));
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

  function weaknesses(deck: Deck, collection?: Collection): Weakness[] {
    const { cards } = deck;
    const count = (role: Role) => countRole(cards, role, catalog);
    const m = metrics(deck);
    const found: Weakness[] = [];
    // Low levels make every matchup bad, so whether it is one depends on the cards alone.
    const real = matchups(deck, collection);
    matchups(deck).slice(0, 2).forEach((hard, i) => {
      if (hard.winRate < 48) found.push({ code: "bad-matchup", matchup: hard.name, value: real[i]!.winRate });
    });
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
      scoreField(swapped).each.slice(0, field.length).forEach((p, i) => {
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
    /** The part (0-1) of its lead over 50% that counts for a deck that is not a known one, as long as the model was trained. */
    ownTrust,
    /** Every known deck, not only the ones used for scoring. */
    metaDecks: known,
    /** The decks every score is worked out against. */
    field,
    arrange,
    arrangeLink,
    metrics,
    atBest,
    /** What the player's levels are compared with; null when win rates leave levels out. */
    normalLevel: levelsCount ? normalLevel : null,
    levelGain,
    matchups,
    versus,
    winConditions,
    against,
    teams,
    weaknesses,
    explainSwaps,
    similarity,
    played,
    check: (deck: Deck, options: { collection?: Collection; slots?: readonly SlotRule[]; excluded?: ReadonlySet<CardId> } = {}) =>
      checkDeck(deck, { catalog, slots: SLOT_RULES, ...options }),
    predict: (a: Deck, b: Deck) => predict(model, a, b) * 100,
    /** The same for a battle that was played: in its own mode, and with the levels both players had. */
    predictPlayed: (a: Deck, b: Deck, levels: readonly [Levels, Levels], played: Group) =>
      predict(modelIn(played), a, b, levelLead(data.model, ...levels, played)) * 100,
    cardName: (id: CardId) => catalog.get(id)?.name ?? `Card ${id}`,
  };
}
