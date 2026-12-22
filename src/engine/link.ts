import type { CardId } from "./types.ts";

const BASE = "https://link.clashroyale.com/deck/en?deck=";

/** The link holds cards and order only, not evolution, hero or tower troop. */
export function deckLink(cards: readonly CardId[]): string {
  return BASE + cards.join(";");
}
