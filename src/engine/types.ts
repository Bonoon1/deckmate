import type { SlotName, SpecialKind } from "../config/deck-rules.ts";
import type { Height } from "./heights.ts";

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

/** Two decks that play together in 2v2. */
export type Team = readonly [Deck, Deck];

export interface MetaDeck {
  name: string;
  cards: CardId[];
  games: number;
  wins: number;
  /** How many people played it, each counted once a day; missing when that was not counted. */
  players?: number;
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
  /** Log-odds for a deck in which no two cards are normally played together. */
  unusual?: number;
  /** What to add to these weights in Ranked, where the same cards do differently. */
  ranked?: { cards: Weights; forms?: Weights; unusual?: number };
}

/** Trophy Road, Ranked, and the highest Ranked leagues, where decks are about equally strong and the matchup decides. */
export type Group = "ladder" | "ranked" | "top";

export interface GroupSettings {
  /** What everything about a deck by itself is multiplied by, because without it the model was too sure. */
  scale: number;
  /** The same for matchups; the same number when it is missing. */
  matchups?: number;
  /** To add for each card, already multiplied. */
  cards?: Weights;
  /** The same for matchups: "lowId-highId", as in a member. */
  versus?: Weights;
  /** To add for exactly this deck, its cards from low to high with commas. Decks that many people copy win less than their cards say. */
  decks?: Weights;
  /** What one average card level adds to `levelWeight`. */
  level: number;
}

export interface ModelFile {
  formatVersion: 1;
  sample: boolean;
  version: string;
  trainedAt: string;
  members: ModelMember[];
  /** How the weights count in each group of battles. Missing in the oldest models; `top` came later than the other two. */
  modes?: Record<"ranked" | "ladder", GroupSettings> & { top?: GroupSettings };
  /** What a card adds against another one when it is played as an Evolution or Hero: "cardId-otherId", the one in its special form first. */
  special?: Weights;
  /** What exactly these decks do differently in the group this model is for. Only there after `forGroup`. */
  decks?: Weights;
  /** Log-odds per average card level of difference; null until unseen battles have confirmed it. */
  levelWeight: number | null;
  /**
   * Log-odds for one level more on each card. Only there once unseen battles have confirmed
   * that levels count more on some cards than on others. It can be below zero: players are
   * matched on trophies, so someone with high spells and the same trophies often plays less well.
   */
  cardLevels?: Weights;
  /** Used in training only. Always treated as zero when predicting. */
  ratingWeight: number | null;
  /**
   * Set for the simple estimate only: a deck's own results count as much as the
   * estimate from this many games, and more after that.
   */
  deckPriorGames?: number;
  /** From this many uses in training, two cards are a normal pair. */
  pairGames?: number;
  /** How often a card or pair was seen in training. */
  support: { cards: Weights; pairs: Weights };
  /**
   * What each card does better or worse in 2v2 than these weights say, in log-odds
   * for the team. Only there once unseen 2v2 battles have confirmed it.
   */
  duo?: { cards: Weights };
  /** No battle from this moment on was used for training. Missing for made-up models. */
  trainedTo?: string;
  /** null for a model that was never tested on unseen games. */
  evaluation: Evaluation | null;
}

/** Whether unseen battles confirm what the training battles say about card levels. Weights are log-odds per average level. */
export interface LevelCheck {
  reliable: boolean;
  /** Test battles with a real level difference, and how many are needed at least. */
  games: number;
  needed: number;
  /** What one level more on all 8 cards adds in log-odds, by the training battles and by the test battles. */
  trained: number;
  tested: number;
  /** Whether levels count more on some cards than on others. `returned` is 1 when the differences came back in newer battles exactly as learned. */
  cards?: { used: boolean; returned: number; error: number | null };
  /** Their standard errors; null when no battle had a level difference. */
  trainedError: number | null;
  testedError: number | null;
}
interface PartResult {
  games: number;
  /** 0-1; null without games. */
  accuracy: number | null;
}
/** How a model did on the newest battles, which it was not trained on. All shares are 0-1. */
export interface Evaluation {
  /** How often the favourite won. */
  accuracy: number;
  /** The same for the average win rate of the cards. */
  baselineAccuracy: number;
  /** Lower is better; always guessing 50% gives 0.6931. */
  logLoss: number;
  baselineLogLoss: number;
  trainGames: number;
  testGames: number;
  testFrom: string;
  testTo: string;
  /** Battles with at least one deck that was not in the training battles. */
  unseenDecks: PartResult;
  modes: Record<"ranked" | "ladder", PartResult>;
  /** Only heights with enough test battles. Missing in models from before 2026-12-23. */
  heights?: (PartResult & Height & { mode: "ranked" | "ladder" })[];
  /** Missing in models from before 2026-12-24. */
  levels?: LevelCheck;
  /** The same battles, but knowing the card levels of both players. Missing when the model does not know what a level is worth. */
  withLevels?: { accuracy: number; logLoss: number; modes: Record<"ranked" | "ladder", PartResult> };
  /** Seen from the favourite: the predicted chance against how often it really won. */
  calibration: { predicted: number; actual: number; games: number }[];
}

/** How the model, which learned from 1v1 only, does in 2v2. Effects are log-odds for the team. */
export interface DuoCheck {
  battles: number;
  /** 0-1: how often the favourite team won. */
  accuracy: number;
  correction: {
    /** Whether the model in use corrects its cards for 2v2. */
    used: boolean;
    /** Battles it was tested on. */
    games: number;
    /** How much the log loss went down on those, with its standard error; null when there were too few. */
    gain: number | null;
    error: number | null;
  };
  /** The team rules of the app: what teams that keep them really win more. */
  rules: { rule: string; effect: number; error: number | null; confirmed: boolean }[];
  /** 2v2 battles needed before a rule can be confirmed. */
  needed: number;
}

/** Why the newest model did not go live. */
export const TRAINING_REASONS = [
  "not-enough-data",
  "not-better-than-guessing",
  "not-better-than-simple",
  "worse-than-live",
  "too-good",
] as const;
/** What the last training run found. Made by scripts/train/train.py. */
export interface TrainingReport {
  formatVersion: 1;
  checkedAt: string;
  battles: number;
  /** Battles needed before a model may go live. */
  needed: number;
  /** Whether any trained model is live, this one or an earlier one. */
  live: boolean;
  /** null when this model went live. */
  reason: (typeof TRAINING_REASONS)[number] | null;
  evaluation: Evaluation | null;
  /** Missing when there were too few 2v2 battles, and in reports from before 2026-12-24. */
  duo?: DuoCheck | null;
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
  /** 0-100, with the player's own levels when levelsIncluded is true, and otherwise at equal levels. */
  winRate: number;
  /** 0-100, always at equal levels. */
  evenWinRate: number;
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

/** How a deck does against everyone with one win condition. */
export interface WinConditionMatchup {
  card: CardId;
  winRate: number;
  /**
   * Points of win rate more or less than the deck gets on average, at equal levels. Far too
   * low levels push every figure down to nearly the same, but the cards still differ as much.
   */
  edge: number;
  /** The popular decks around the player that hold it, most popular first. */
  decks: Matchup[];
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
