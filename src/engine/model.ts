import { DECK_SIZE } from "../config/deck-rules.ts";
import { popularity } from "./heights.ts";
import type { CardId, Deck, Form, Group, GroupSettings, MetaDeck, ModelFile, ModelMember, Team, Weights } from "./types.ts";

export const pairKey = (a: CardId, b: CardId) => (a < b ? `${a}-${b}` : `${b}-${a}`);
export const formKey = (id: CardId, form: Form) => `${id}:${form}`;
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
export const logit = (p: number) => Math.log(p / (1 - p));

/** Weight of card a in one deck against card b in the other; antisymmetric. */
function matchupWeight(member: ModelMember, a: CardId, b: CardId): number {
  if (a === b || !member.matchups) return 0;
  const w = member.matchups[pairKey(a, b)] ?? 0;
  return a < b ? w : -w;
}

/** What the cards of deck A that are in a special form add against the cards of deck B. */
function specialLead({ special }: ModelFile, a: Deck, b: Deck): number {
  let x = 0;
  if (special) for (const i of a.cards) if (a.forms[i]) for (const j of b.cards) x += special[`${i}-${j}`] ?? 0;
  return x;
}

/**
 * What exactly this deck does better or worse than its cards say, for whoever plays it now. People copy
 * popular decks on Trophy Road and win less with them than others with a deck that differs in one card.
 */
export const copiedEdge = ({ decks }: ModelFile, { cards }: Deck): number => (decks && decks[cards.toSorted((a, b) => a - b).join()]) ?? 0;

function strength(member: ModelMember, deck: Deck): number {
  let s = 0;
  deck.cards.forEach((id, i) => {
    s += member.cards[id] ?? 0;
    const form = deck.forms[id];
    if (form) s += member.forms?.[formKey(id, form)] ?? 0;
    for (let j = i + 1; j < deck.cards.length; j++)
      s += member.pairs?.[pairKey(id, deck.cards[j]!)] ?? 0;
  });
  return s;
}

function memberLogit(member: ModelMember, a: Deck, b: Deck): number {
  let x = strength(member, a) - strength(member, b);
  for (const i of a.cards) for (const j of b.cards) x += matchupWeight(member, i, j);
  return x;
}

/**
 * How strange a deck is, 0-1: the share of its pairs that are hardly ever played
 * together, squared. People avoid bad combinations, so no battle shows how bad
 * they are, and without this a search would run straight to them.
 */
function strangeness(model: ModelFile, cards: readonly CardId[], uses: (a: CardId, b: CardId) => number): number {
  const { pairGames } = model;
  if (!pairGames || cards.length < 2) return 0;
  let known = 0;
  for (let i = 0; i < cards.length; i++)
    for (let j = i + 1; j < cards.length; j++) known += Math.min(1, uses(cards[i]!, cards[j]!) / pairGames);
  return (1 - known / ((cards.length * (cards.length - 1)) / 2)) ** 2;
}

const scaled = (scale: number, weights: Weights = {}, extra: Weights = {}): Weights =>
  Object.fromEntries([...new Set([...Object.keys(weights), ...Object.keys(extra)])].map((key) => [key, scale * ((weights[key] ?? 0) + (extra[key] ?? 0))]));

/** A model from before there were three groups counts the same in all of Ranked. */
const settings = ({ modes }: ModelFile, group: Group): GroupSettings | undefined => modes?.[group] ?? modes?.[group === "ladder" ? "ladder" : "ranked"];

/**
 * The model as it counts in one group of battles. The same cards do differently in
 * Ranked and on Trophy Road, so everything below expects a model that went through here.
 */
export function forGroup(model: ModelFile, group: Group): ModelFile {
  const rest = { ...model };
  delete rest.modes;
  const { scale = 1, matchups = scale, cards: added = {}, versus = {}, decks } = settings(model, group) ?? {};
  if (decks) rest.decks = decks;
  if (model.special && matchups !== 1) rest.special = scaled(matchups, model.special);
  if (scale === 1 && matchups === 1 && ![added, versus].some((w) => Object.keys(w).length) && !model.members.some((m) => m.ranked)) return rest;
  return {
    ...rest,
    members: model.members.map(({ ranked, ...member }) => {
      const extra = group === "ladder" ? undefined : ranked;
      return {
        ...member,
        cards: scaled(1, scaled(scale, member.cards, extra?.cards), added),
        forms: scaled(scale, member.forms, extra?.forms),
        pairs: scaled(scale, member.pairs),
        matchups: scaled(1, scaled(matchups, member.matchups), versus),
        unusual: scale * ((member.unusual ?? 0) + (extra?.unusual ?? 0)),
      };
    }),
  };
}

/** The level of each card in a deck. */
export type Levels = ReadonlyMap<CardId, number>;

/** Log-odds that one level more on a card adds, or null when nobody knows what a level is worth. Takes the model as it came. */
export const levelWorth = (model: ModelFile, card: CardId, group: Group): number | null =>
  model.levelWeight === null ? null : (model.cardLevels?.[card] ?? model.levelWeight / DECK_SIZE) + (settings(model, group)?.level ?? 0) / DECK_SIZE;

/**
 * Log-odds that the levels of deck A add against deck B; 0 when the model does not
 * know what a level is worth. Takes the model as it came, not from `forGroup`.
 */
export function levelLead(model: ModelFile, a: Levels, b: Levels, group: Group): number {
  const all = [...a.values(), ...b.values()];
  const middle = all.reduce((n, level) => n + level, 0) / all.length;
  const side = (levels: Levels) => {
    let sum = 0;
    for (const [card, level] of levels) sum += (level - middle) * (levelWorth(model, card, group) ?? 0);
    return sum;
  };
  return model.levelWeight === null ? 0 : side(a) - side(b);
}

function logOdds(model: ModelFile, a: Deck, b: Deck): number {
  const uses = (i: CardId, j: CardId) => model.support.pairs[pairKey(i, j)] ?? 0;
  const strange = strangeness(model, a.cards, uses) - strangeness(model, b.cards, uses);
  let x = specialLead(model, a, b) - specialLead(model, b, a);
  for (const member of model.members) x += member.share * (memberLogit(member, a, b) + (member.unusual ?? 0) * strange);
  return x;
}

/**
 * Chance (0-1) that deck A beats deck B between equally rated players, with equal
 * levels unless there is a `lead`. Built from differences only, so
 * predict(A, B) + predict(B, A) = 1.
 */
export const predict = (model: ModelFile, a: Deck, b: Deck, lead = 0): number => sigmoid(logOdds(model, a, b) + copiedEdge(model, a) - copiedEdge(model, b) + lead);

/** What a deck does better in 2v2 than in 1v1, in log-odds for its team. */
export const duoEdge = (model: ModelFile, { cards }: Deck): number => cards.reduce((n, id) => n + (model.duo?.cards[id] ?? 0), 0);

/**
 * Chance (0-1) that team A beats team B: the average of the four deck pairs. That
 * was right in 55.7% of the first 3,331 collected 2v2 battles, none of which the
 * model had learned from.
 */
export function predictTeams(model: ModelFile, a: Team, b: Team): number {
  let x = 0;
  for (const one of a) for (const other of b) x += logOdds(model, one, other) / 4;
  for (const deck of a) x += duoEdge(model, deck);
  for (const deck of b) x -= duoEdge(model, deck);
  return sigmoid(x);
}

/** The members of a model as one, for when only their average matters. */
function average({ members }: ModelFile): ModelMember {
  const sum = (weights: (member: ModelMember) => Weights | null | undefined) => {
    const total: Record<string, number> = {};
    for (const member of members)
      for (const [key, w] of Object.entries(weights(member) ?? {})) total[key] = (total[key] ?? 0) + member.share * w;
    return total;
  };
  return {
    name: "average",
    share: 1,
    cards: sum((m) => m.cards),
    forms: sum((m) => m.forms),
    pairs: sum((m) => m.pairs),
    matchups: sum((m) => m.matchups),
    unusual: members.reduce((n, m) => n + m.share * (m.unusual ?? 0), 0),
  };
}

/**
 * Makes scoring one deck of a team against many teams cheap. Gives its log-odds
 * against each of them: the average of two decks is what predictTeams says.
 */
export function compileTeams(model: ModelFile, rivals: readonly Team[]) {
  const all = average(model);
  const uses = pairTable(model.support.pairs);
  const pair = pairTable(all.pairs);
  const unusual = all.unusual ?? 0;
  const against = Float64Array.from(rivals, (team) =>
    team.reduce((n, deck) => n + (strength(all, deck) + unusual * strangeness(model, deck.cards, uses)) / 2 + duoEdge(model, deck), 0),
  );
  /** What a card adds against each team. */
  const row = keptRows((id) => {
    const own = (all.cards[id] ?? 0) + 2 * (model.duo?.cards[id] ?? 0);
    return Float64Array.from(rivals, (team) => own + team.reduce((n, deck) => n + cardAgainst(model, all, id, deck), 0) / 2);
  });
  /** What it adds to that in its special form. */
  const specialRow = keptRows((id) => Float64Array.from(rivals, (team) => team.reduce((n, deck) => n + specialAgainst(model, id, deck), 0) / 2));
  return ({ cards, forms }: Deck): Float64Array => {
    let own = unusual * strangeness(model, cards, uses);
    for (let i = 0; i < cards.length; i++) {
      const form = forms[cards[i]!];
      if (form) own += all.forms?.[formKey(cards[i]!, form)] ?? 0;
      for (let j = i + 1; j < cards.length; j++) own += pair(cards[i]!, cards[j]!);
    }
    const lead = new Float64Array(rivals.length);
    addRows(lead, cards, forms, row, model.special && specialRow);
    for (let i = 0; i < lead.length; i++) lead[i]! += own - against[i]!;
    return lead;
  };
}

type Rows = (id: CardId) => Float64Array;
/** Works out a row of figures for a card only once. */
function keptRows(make: Rows): Rows {
  const rows = new Map<CardId, Float64Array>();
  return (id) => {
    let r = rows.get(id);
    if (!r) rows.set(id, (r = make(id)));
    return r;
  };
}
/** Matchups of one card against a deck, with what the special forms in that deck do to it. */
function cardAgainst({ special }: ModelFile, member: ModelMember, id: CardId, { cards, forms }: Deck): number {
  let x = 0;
  for (const b of cards) x += matchupWeight(member, id, b) - (special && forms[b] ? (special[`${b}-${id}`] ?? 0) : 0);
  return x;
}
/** What a card adds against a deck by being in its special form. */
const specialAgainst = ({ special }: ModelFile, id: CardId, { cards }: Deck): number => (special ? cards.reduce((n, b) => n + (special[`${id}-${b}`] ?? 0), 0) : 0);
/** Adds the rows of all cards in a deck, and those of the cards in a special form. */
function addRows(to: Float64Array, cards: readonly CardId[], forms: Deck["forms"], row: Rows, special?: Rows) {
  for (const id of cards) {
    const r = row(id);
    for (let i = 0; i < to.length; i++) to[i]! += r[i]!;
    if (!special || !forms[id]) continue;
    const s = special(id);
    for (let i = 0; i < to.length; i++) to[i]! += s[i]!;
  }
}

/** What is known of a deck without asking the models one by one. All of them are 0-1. */
export interface Outline {
  /** The average win rate against the field. */
  mean: number;
  /** The mean without a lead. */
  even: number;
  /** Spread between the decks of the field. */
  deviation: number;
}
export interface FieldResult extends Outline {
  /** Win rate (0-1) against each deck, in the same order. */
  each: number[];
  /** Spread between the models in the ensemble. */
  disagreement: number;
  /** What `trust` changed, in log-odds; the same against every deck. */
  believed: number;
}

/** Numeric lookup for "low-high" weights; string keys are too slow in a search. */
export function pairTable(weights: Weights | undefined): (a: CardId, b: CardId) => number {
  const index = new Map<CardId, number>();
  const at = (id: CardId) => {
    let i = index.get(id);
    if (i === undefined) index.set(id, (i = index.size));
    return i;
  };
  const entries = Object.entries(weights ?? {}).map(([key, w]) => {
    const [a, b] = key.split("-").map(Number) as [CardId, CardId];
    return [at(a), at(b), w] as const;
  });
  const n = index.size;
  const table = new Float64Array(n * n);
  for (const [a, b, w] of entries) table[a * n + b] = table[b * n + a] = w;
  return (a, b) => {
    const i = index.get(a);
    const j = index.get(b);
    return i === undefined || j === undefined ? 0 : table[i * n + j]!;
  };
}

/** How often each deck of the field is met; together 1. */
function shares(field: readonly { meta: MetaDeck }[]): number[] {
  const everyone = field.reduce((n, f) => n + popularity(f.meta), 0);
  return field.map((f) => popularity(f.meta) / everyone);
}

/**
 * The part of `compileField` that needs only the average of the models, several times
 * faster. It gives the same figures, apart from the rounding of the last decimals.
 */
export function compileOutline(model: ModelFile, field: readonly { deck: Deck; meta: MetaDeck }[]) {
  const all = average(model);
  const met = Float64Array.from(shares(field));
  const uses = pairTable(model.support.pairs);
  const pair = pairTable(all.pairs);
  const unusual = all.unusual ?? 0;
  const forms = new Map(Object.entries(all.forms ?? {}));
  const opponent = Float64Array.from(field, (f) => strength(all, f.deck) + unusual * strangeness(model, f.deck.cards, uses) + copiedEdge(model, f.deck));
  // What a card adds against every deck of the field.
  const row = keptRows((id) => Float64Array.from(field, (f) => (all.cards[id] ?? 0) + cardAgainst(model, all, id, f.deck)));
  const specialRow = keptRows((id) => Float64Array.from(field, (f) => specialAgainst(model, id, f.deck)));
  const x = new Float64Array(field.length);
  const averageWith = (more: number) => {
    let mean = 0;
    for (let i = 0; i < x.length; i++) mean += met[i]! / (1 + Math.exp(-(x[i]! + more)));
    return mean;
  };
  return (deck: Deck, lead = 0, trust?: (odds: number) => number): Outline => {
    const { cards } = deck;
    let own = unusual * strangeness(model, cards, uses);
    for (let i = 0; i < cards.length; i++) {
      const form = deck.forms[cards[i]!];
      if (form) own += forms.get(formKey(cards[i]!, form)) ?? 0;
      for (let j = i + 1; j < cards.length; j++) own += pair(cards[i]!, cards[j]!);
    }
    for (let i = 0; i < x.length; i++) x[i] = own - opponent[i]!;
    addRows(x, cards, deck.forms, row, model.special && specialRow);
    let even = averageWith(0);
    const believed = trust ? trust(logit(even)) - logit(even) : 0;
    if (believed) even = averageWith(believed);
    let mean = 0;
    let squares = 0;
    for (let i = 0; i < x.length; i++) {
      const p = 1 / (1 + Math.exp(-(x[i]! + believed + lead)));
      mean += met[i]! * p;
      squares += met[i]! * p * p;
    }
    return { mean, even, deviation: Math.sqrt(Math.max(0, squares - mean * mean)) };
  };
}

/**
 * Tables that make scoring one deck against the whole field cheap. What copying does to a deck
 * counts for the opponents only: they play it already, while a player who takes over a deck
 * gets the cards and not the people who play it now.
 */
export function compileField(model: ModelFile, field: readonly { deck: Deck; meta: MetaDeck }[]) {
  const met = shares(field);
  const uses = pairTable(model.support.pairs);
  const strange = field.map((f) => strangeness(model, f.deck.cards, uses));
  const members = model.members.map((member) => {
    const pair = pairTable(member.pairs);
    // Card weight plus its matchup weights against every known deck.
    const row = keptRows((id) => Float64Array.from(field, (f) => (member.cards[id] ?? 0) + cardAgainst(model, member, id, f.deck)));
    return { member, pair, row, opponent: field.map((f, i) => strength(member, f.deck) + (member.unusual ?? 0) * strange[i]! + copiedEdge(model, f.deck)) };
  });
  // The same in every model.
  const specialRow = keptRows((id) => Float64Array.from(field, (f) => specialAgainst(model, id, f.deck)));
  const total = new Float64Array(field.length);
  const x = new Float64Array(field.length);

  const averageOf = (chances: readonly number[]) => chances.reduce((n, p, i) => n + met[i]! * p, 0);

  /**
   * `lead` is one in log-odds that has nothing to do with the cards, such as higher levels.
   * `trust` turns what the cards say, as log-odds on average, into what is believed of it.
   */
  return ({ cards, forms }: Deck, lead = 0, trust?: (odds: number) => number): FieldResult => {
    total.fill(0);
    const odd = strangeness(model, cards, uses);
    const means = members.map(({ member, pair, row, opponent }) => {
      let own = (member.unusual ?? 0) * odd;
      for (let i = 0; i < cards.length; i++) {
        const form = forms[cards[i]!];
        if (form) own += member.forms?.[formKey(cards[i]!, form)] ?? 0;
        for (let j = i + 1; j < cards.length; j++) own += pair(cards[i]!, cards[j]!);
      }
      x.fill(own);
      addRows(x, cards, forms, row, model.special && specialRow);
      let mean = 0;
      for (let i = 0; i < x.length; i++) {
        const logit = x[i]! - opponent[i]!;
        total[i]! += member.share * logit;
        mean += met[i]! * sigmoid(logit);
      }
      return mean;
    });
    const chances = (more: number) => Array.from(total, (odds) => sigmoid(odds + more));
    let fair = chances(0);
    let even = averageOf(fair);
    const believed = trust ? trust(logit(even)) - logit(even) : 0;
    if (believed) even = averageOf((fair = chances(believed)));
    const each = lead ? chances(believed + lead) : fair;
    const mean = lead ? averageOf(each) : even;
    let variance = 0;
    each.forEach((p, i) => (variance += met[i]! * (p - mean) ** 2));
    const average = means.reduce((a, b) => a + b, 0) / means.length;
    return {
      each,
      mean,
      even,
      deviation: Math.sqrt(variance),
      disagreement: Math.sqrt(means.reduce((n, m) => n + (m - average) ** 2, 0) / means.length),
      believed,
    };
  };
}
