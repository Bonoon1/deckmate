import type { CardId } from "../engine/index.ts";

/** What a card is, at the level the file names. A figure without a source is left out. */
export interface CardFacts {
  targets?: "ground" | "air and ground" | "buildings";
  hits?: "single" | "area";
  flying?: boolean;
  speed?: string;
  /** In tiles. */
  range?: number;
  radius?: number;
  /** Seconds between two attacks. */
  hitSpeed?: number;
  units?: number;
  /** The figures are for one of several different units; `special` says which. */
  mixed?: boolean;
  hitpoints?: number;
  shield?: number;
  damage?: number;
  towerDamage?: number;
  /** Seconds a building or spell lasts. */
  lasts?: number;
  special?: string;
}

/** How a card is played. This is judgement, not a source. */
export interface CardPlay {
  job: string;
  strongAgainst: string[];
  weakTo: string[];
  worksWith: string[];
  why: string;
  mistake: string;
}

export interface CardKnowledge {
  name: string;
  facts: CardFacts;
  /** Facts that no source gave. */
  judged?: string[];
  evolution?: { cycles: number; does: string };
  hero?: { elixir: number; does: string };
  /** Of a Champion. The cost is left out when no source gave it. */
  ability?: { elixir?: number; does: string };
  play: CardPlay;
  /** Counters under `play` that the collected battles contradict. */
  disputed?: string[];
  sources: string[];
}

export interface DeckKind {
  id: string;
  name: string;
  /** What players call it, in English and Dutch. */
  words: string[];
  plan: string;
  needs: string[];
  strugglesAgainst: string;
  tip: string;
  recognise: { cards?: string[]; atLeast?: number; elixirAtMost?: number; onlyWithoutOthers?: boolean };
  /** Counted in the collected battles, in points of win rate. */
  betterAgainst: { kind: string; points: number; error: number }[];
  sources: string[];
}

export interface KnowledgeSource {
  title: string;
  url: string;
  published?: string;
}
export interface CardFile {
  level: number;
  checked: string;
  sources: Record<string, KnowledgeSource>;
  cards: Record<string, CardKnowledge>;
}
export interface DeckFile {
  sources: Record<string, KnowledgeSource>;
  kinds: DeckKind[];
}

export interface Knowledge {
  /** Hitpoints and damage are at this card level. */
  level: number;
  checked: string;
  sources: ReadonlyMap<string, KnowledgeSource>;
  cards: ReadonlyMap<CardId, CardKnowledge>;
  idOf: ReadonlyMap<string, CardId>;
  kinds: readonly DeckKind[];
}

export function readKnowledge(cards: CardFile, decks: DeckFile): Knowledge {
  const entries = Object.entries(cards.cards).map(([id, card]) => [Number(id), card] as const);
  return {
    level: cards.level,
    checked: cards.checked,
    sources: new Map(Object.entries({ ...cards.sources, ...decks.sources })),
    cards: new Map(entries),
    idOf: new Map(entries.map(([id, card]) => [card.name, id])),
    kinds: decks.kinds,
  };
}

let loaded: Promise<Knowledge | null> | null = null;
/** The files are only fetched when a question needs them. Without a connection the chat does without. */
export const loadKnowledge = (): Promise<Knowledge | null> =>
  (loaded ??= Promise.all([import("../../data/card-knowledge.json"), import("../../data/deck-knowledge.json")])
    .then(([cards, decks]) => readKnowledge(cards.default as unknown as CardFile, decks.default as unknown as DeckFile))
    .catch(() => {
      loaded = null;
      return null;
    }));

const MOST_KINDS = 2;
/** What kind of deck this is, clearest first. Many decks are a mix, and some are no kind at all. */
export function kindsOf(book: Knowledge, cards: readonly CardId[], elixirOf: (id: CardId) => number | null | undefined): DeckKind[] {
  const names = new Set(cards.map((id) => book.cards.get(id)?.name));
  const costs = cards.flatMap((id) => elixirOf(id) ?? []);
  const average = costs.reduce((a, b) => a + b, 0) / costs.length;
  const found: DeckKind[] = [];
  for (const kind of book.kinds) {
    const { cards: marks, atLeast = 1, elixirAtMost, onlyWithoutOthers } = kind.recognise;
    if (onlyWithoutOthers && found.length) continue;
    if (marks && marks.filter((name) => names.has(name)).length < atLeast) continue;
    if (elixirAtMost !== undefined && !(average <= elixirAtMost)) continue;
    found.push(kind);
  }
  return found.slice(0, MOST_KINDS);
}

/** The kinds that did better against this one in the collected battles. */
export const worseAgainst = (book: Knowledge, kind: DeckKind) => book.kinds.filter((k) => k.betterAgainst.some((b) => b.kind === kind.id));

/** Damage spells that hit once or in one place, cheapest first. */
const SPELLS = ["Zap", "Giant Snowball", "The Log", "Barbarian Barrel", "Arrows", "Royal Delivery", "Fireball", "Poison", "Lightning", "Rocket"];
const isTroop = (id: CardId) => Math.floor(id / 1_000_000) === 26;
/**
 * Which spells kill a troop alone, and which it survives, at equal card levels.
 * null when that cannot be told: no troop, a shield, different units, or no figure with a source.
 */
export function spellsAgainst(book: Knowledge, id: CardId): { kill: string[]; survives: string[] } | null {
  const facts = book.cards.get(id)?.facts;
  if (!facts?.hitpoints || facts.shield || facts.mixed || !isTroop(id)) return null;
  const result = { kill: [] as string[], survives: [] as string[] };
  for (const name of SPELLS) {
    const spell = book.cards.get(book.idOf.get(name) ?? 0)?.facts;
    if (!spell?.damage || (facts.flying && spell.targets === "ground")) continue;
    (spell.damage >= facts.hitpoints ? result.kill : result.survives).push(name);
  }
  return result;
}

/** What is wrong with the files: cards without an entry, names that do not exist, sources that are not listed. */
export function knowledgeProblems(book: Knowledge, live: Iterable<{ id: CardId; name: string }>): string[] {
  const problems: string[] = [];
  const names = new Set([...book.cards.values()].map((c) => c.name));
  for (const { id, name } of live) {
    const found = book.cards.get(id);
    if (!found) problems.push(`${name} has no entry`);
    else if (found.name !== name) problems.push(`${id} is called ${name}, not ${found.name}`);
  }
  const check = (where: string, list: readonly string[]) => {
    for (const name of list) if (!names.has(name)) problems.push(`${where} names ${name}, which is no card`);
    if (new Set(list).size < list.length) problems.push(`${where} names a card twice`);
  };
  const sourced = (where: string, keys: readonly string[]) => {
    if (!keys.length) problems.push(`${where} has no source`);
    for (const key of keys) if (!book.sources.has(key)) problems.push(`${where} has an unknown source ${key}`);
  };
  for (const { name, play, disputed = [], sources } of book.cards.values()) {
    const counters = [...play.strongAgainst, ...play.weakTo];
    check(`${name}, counters`, counters);
    check(`${name}, partners`, play.worksWith);
    if ([...counters, ...play.worksWith].includes(name)) problems.push(`${name} names itself`);
    for (const other of disputed) if (!counters.includes(other)) problems.push(`${name} disputes ${other}, which it does not name`);
    sourced(name, sources);
  }
  const kinds = new Set(book.kinds.map((k) => k.id));
  for (const kind of book.kinds) {
    check(kind.name, kind.recognise.cards ?? []);
    for (const { kind: other } of kind.betterAgainst) if (!kinds.has(other)) problems.push(`${kind.name} names ${other}, which is no kind of deck`);
    sourced(kind.name, kind.sources);
  }
  return problems;
}
