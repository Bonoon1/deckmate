import { DECK_SIZE } from "../config/deck-rules.ts";
import type { CardId } from "./types.ts";

const BASE = "https://link.clashroyale.com/deck/en?deck=";

/** The link holds cards and order only, not evolution, hero or tower troop. */
export function deckLink(cards: readonly CardId[]): string {
  return BASE + cards.join(";");
}

/** The cards in a deck link, also when it is part of a longer shared text. null when there is none. */
export function readDeckLink(text: string): CardId[] | null {
  const list = /[?&]deck=([\d;]+)/i.exec(text.replace(/%3b/gi, ";"))?.[1];
  const cards = list?.split(";").filter(Boolean).map(Number) ?? [];
  const usable = cards.length > 0 && cards.length <= DECK_SIZE && new Set(cards).size === cards.length;
  return usable && cards.every((id) => id > 0 && Number.isSafeInteger(id)) ? cards : null;
}
