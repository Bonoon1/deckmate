/**
 * Deck rules change often. Keep every rule, its source and the date it was
 * checked in this one file.
 */
export type SpecialKind = "evolution" | "hero" | "champion";
export type SlotName = "evolution" | "hero" | "wild";

export interface SlotRule {
  name: SlotName;
  /** Position in the deck (0-based) and in the deck link. */
  index: number;
  accepts: readonly SpecialKind[];
  /** Trophy Road arena at which the slot opens. */
  unlockArena: number;
}

export const DECK_SIZE = 8;

export const SLOT_RULES: readonly SlotRule[] = [
  { name: "evolution", index: 0, accepts: ["evolution"], unlockArena: 3 },
  { name: "hero", index: 1, accepts: ["hero", "champion"], unlockArena: 5 },
  { name: "wild", index: 2, accepts: ["evolution", "hero", "champion"], unlockArena: 10 },
];

/**
 * Archer Queen Evolution in the wild slot merges the other special slots into
 * one wild slot, so she leaves room for exactly one other special card. That
 * slot is the second position: it held the other card in all 3,753 decks of
 * this kind among the first 6,515 collected battles (2026-12-22).
 */
export const MERGE_EXCEPTION = {
  cardId: 26000072,
  form: "evolution",
  slot: "wild",
  otherSpecialCards: 1,
  otherIndex: 1,
} as const;

/**
 * A Clan War needs four decks that share no card, played at the player's own
 * card levels. Heroes work there too. Supercell does not say whether the wild
 * slot does; the app assumes the same slots as on Trophy Road.
 */
export const WAR_DECKS = 4;

/**
 * In 2v2 every card plays at this level, whatever its owner has: so it was for all
 * 106,592 cards in the first 3,331 collected battles. Which cards and forms someone
 * owns does count. 2v2 runs as an event, so this can change; the collector tells
 * when it does. Assumption: the same special slots as on Trophy Road.
 */
export const DUO_LEVEL = 11;
/** Two decks of one team may share this many cards, as 73% of the teams in those battles did. */
export const TEAM_SHARED_CARDS = 1;

export const RULE_SOURCES = [
  {
    rule: "Three special slots and their arenas",
    source: "https://supercell.com/en/games/clashroyale/blog/news/mid-march-update/",
    checked: "2026-12-22",
  },
  {
    rule: "Archer Queen Evolution merges the other slots",
    source:
      "https://supercell.com/en/games/clashroyale/blog/release-notes/new-season-fight-the-holiday-spirit/",
    checked: "2026-12-22",
  },
  {
    rule: "Clan War: four decks, 32 different cards, own card levels",
    source: "https://support.clashroyale.com/hc/en-us/articles/49484904440987-War-Decks",
    checked: "2026-12-23",
  },
  {
    // Clan Trophies decide which clans race each other, not who meets whom.
    rule: "Clan War opponents have about as many trophies as the player, whatever league their clan is in",
    source: "https://support.clashroyale.com/hc/en-us/articles/49484912438811-Matchmaking",
    checked: "2026-12-23",
  },
  {
    rule: "2v2: own decks, every card at level 11",
    source: "The collected 2v2 battles of 2026-11-26 to 2026-12-23. Supercell's news does not say.",
    checked: "2026-12-23",
  },
] as const;

/** The highest card level in the game; used to normalise levels per rarity. */
export const MAX_GAME_LEVEL = 16;
export const MIN_ANTI_AIR = 2;
/** Decks shown together share at most this many cards. */
export const MAX_SHARED_CARDS = 5;
/** Decks count as similar from this many shared cards. */
export const SIMILAR_DECK_CARDS = 6;
