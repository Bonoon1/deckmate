import { expect, it } from "vitest";
import {
  createSearch, openSlots, seededRandom, sharedCards, type Collection, type Deck, type OwnedCard, type SlotRule,
} from "../src/engine/index.ts";
import { broken, engine, id } from "./helpers.ts";

const { catalog } = engine;
const COLLECTIONS = 200;
/** One test file per part, so the parts run next to each other. */
export const PARTS = 8;

export /** Independent, position-based slot check, written separately from the engine. */
function slotsAreValid(deck: Deck, open = 3): boolean {
  const queenMerges = deck.forms[id("Archer Queen")] === "evolution";
  let specials = 0;
  return deck.cards.every((card, i) => {
    const form = deck.forms[card];
    const champion = catalog.get(card)!.rarity === "champion";
    if (!form && !champion) return true;
    specials++;
    if (i >= open) return false;
    if (queenMerges) return card === id("Archer Queen") ? i === 2 : i === 1 && specials <= 2;
    if (i === 0) return form === "evolution";
    if (i === 1) return form === "hero" || (champion && !form);
    return true;
  });
}

/** The same 200 collections every time, whichever part asks for them. */
export function randomCollections(): { mine: Collection; slots: SlotRule[] }[] {
  const random = seededRandom(42);
  return Array.from({ length: COLLECTIONS }, (_, n) => {
    const share = 0.1 + 0.9 * random();
    const mine = new Map<number, OwnedCard>();
    for (const c of catalog.values())
      if (random() < share)
        mine.set(c.id, { id: c.id, level: 9 + Math.floor(random() * 8), forms: c.forms.filter(() => random() < 0.5) });
    return { mine, slots: openSlots([undefined, 1, 4, 7, 12][n % 5]) };
  });
}
/** Small random collections rarely hold a known deck; larger ones must get something. */
export const isLarge = (c: { mine: Collection; slots: readonly SlotRule[] }) => c.mine.size >= 60 && c.slots.length === 3;

export const testPart = (part: number) =>
  it(`makes no invalid deck for random collections, part ${part + 1} of ${PARTS}`, { timeout: 120_000 }, () => {
    const all = randomCollections().filter((_, n) => n % PARTS === part);
    expect(all).toHaveLength(COLLECTIONS / PARTS);
    for (const c of all) {
      const { mine, slots } = c;
      const { decks, notes } = createSearch(engine, { collection: mine, slots }).recommend();
      if (decks.length < 5) expect(notes.length).toBeGreaterThan(0);
      if (isLarge(c)) expect(decks.length).toBeGreaterThan(0);
      decks.forEach((d, i) => {
        expect(broken(d.deck, { collection: mine, slots })).toEqual([]);
        expect(slotsAreValid(d.deck, slots.length)).toBe(true);
        for (const other of decks.slice(i + 1)) expect(sharedCards(d.deck.cards, other.deck.cards)).toBeLessThanOrEqual(5);
      });
    }
  });
