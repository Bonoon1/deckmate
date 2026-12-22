import type { SlotName, SpecialKind } from "../config/deck-rules.ts";

export type CardId = number;
export type Rarity = "common" | "rare" | "epic" | "legendary" | "champion";
export type CardType = "troop" | "building" | "spell";
/** The form a card is played in. Champions have no separate form. */
export type Form = "evolution" | "hero";

export const ROLES = [
  "win-condition",
  "small-spell",
  "big-spell",
  "support-spell",
  "anti-air",
  "splash",
  "building",
  "tank",
  "cycle",
  "swarm",
  "flying",
  "tank-killer",
  "building-targeter",
] as const;
export type Role = (typeof ROLES)[number];

/** One entry of the official GET /cards response. */
export interface ApiCard {
  id: CardId;
  name: string;
  rarity: string;
  maxLevel: number;
  elixirCost?: number;
  /** Bit flags, not a level: 1 = evolution, 2 = hero, 3 = both. */
  maxEvolutionLevel?: number;
  iconUrls?: { medium?: string; evolutionMedium?: string; heroMedium?: string };
}

export interface Card {
  id: CardId;
  name: string;
  rarity: Rarity;
  type: CardType;
  elixir: number | null;
  forms: readonly Form[];
  /** Empty when the card is not in data/card-roles.json yet. */
  roles: readonly Role[];
  /** 0 = pure defence, 100 = pure attack. */
  lean: number;
  icons: { base?: string; evolution?: string; hero?: string };
}

/** Keyed by card id, or by card name when the id has not been confirmed yet. */
export type RoleTable = Record<string, { name: string; roles: string[]; lean: number }>;

export interface OwnedCard {
  id: CardId;
  /** In-game level (1-16), already normalised for rarity. */
  level: number;
  forms: readonly Form[];
}
export type Collection = ReadonlyMap<CardId, OwnedCard>;

/** Cards in slot order plus the form in which each special card is played. */
export interface Deck {
  cards: readonly CardId[];
  forms: Readonly<Record<string, Form>>;
}

export interface MetaDeck {
  name: string;
  cards: CardId[];
  games: number;
  wins: number;
  /** The forms these cards were played in most often. */
  forms?: Readonly<Record<string, Form>>;
}

export type Weights = Record<string, number>;

/** One model in the ensemble. Every part is optional except the card weights. */
export interface ModelMember {
  name: string;
  /** Share of this member in the final prediction; shares add up to 1. */
  share: number;
  cards: Weights;
  /** "cardId:form" */
  forms?: Weights;
  /** "lowId-highId", both cards in the same deck */
  pairs?: Weights;
  /** "lowId-highId", low in deck A and high in deck B; reversed = negated */
  matchups?: Weights;
}

export interface ModelFile {
  formatVersion: 1;
  sample: boolean;
  version: string;
  trainedAt: string;
  members: ModelMember[];
  /** Log-odds per average card level of difference; null = not enough data. */
  levelWeight: number | null;
  /** Used in training only. Always treated as zero when predicting. */
  ratingWeight: number | null;
  /**
   * Set for the simple estimate only: a deck's own results count as much as the
   * estimate from this many games, and more after that.
   */
  deckPriorGames?: number;
  /** How often a card or pair was seen in training. */
  support: { cards: Weights; pairs: Weights };
  /** null until the model has been tested on unseen games. */
  evaluation: null | {
    accuracy: number;
    baselineAccuracy: number;
    unseenDeckAccuracy: number | null;
    testGames: number;
    testFrom: string;
    testTo: string;
    calibration: { predicted: number; actual: number; games: number }[];
  };
}

export type IssueCode =
  | "card-count"
  | "duplicate"
  | "unknown-card"
  | "no-role"
  | "not-owned"
  | "slots"
  | "no-win-condition"
  | "no-spell"
  | "anti-air"
  | "excluded";
export interface DeckIssue {
  code: IssueCode;
  message: string;
  cards: CardId[];
}

export interface DeckMetrics {
  /** 0-100, at equal levels unless levelsIncluded is true. */
  winRate: number;
  /** The same prediction without the results of exactly this deck, so a new deck can be compared fairly. */
  cardsWinRate: number;
  levelsIncluded: boolean;
  exactGames: number;
  /** Games won with exactly this deck. */
  exactWins: number;
  similarGames: number;
  averageElixir: number;
  cycle: number;
  consistency: number;
  confidence: number;
  attackDefence: number;
  f2p: number;
  /** Win rate minus a penalty for uncertainty. Used for ranking only. */
  score: number;
}

export interface Matchup {
  name: string;
  deck: Deck;
  winRate: number;
}

export type WeaknessCode =
  | "bad-matchup"
  | "few-anti-air"
  | "no-building"
  | "no-small-spell"
  | "no-big-spell"
  | "no-splash"
  | "no-tank-killer"
  | "expensive"
  | "attack-heavy"
  | "defence-heavy"
  | "uncertain";
export interface Weakness {
  code: WeaknessCode;
  /** The number behind the weakness, always from the engine. */
  value?: number;
  matchup?: string;
}

export interface Swap {
  out: CardId;
  in: CardId;
  /** Role the new card adds that the deck did not have, if any. */
  addsRole?: Role;
  /** Known deck against which this swap helps most. */
  bestAgainst?: string;
  bestAgainstGain?: number;
}

export type Style =
  | "defensive"
  | "aggressive"
  | "fast"
  | "heavy"
  | "air"
  | "bait"
  | "siege"
  | "control"
  | "f2p";

export type { SlotName, SpecialKind };
