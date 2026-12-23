import { expect, it } from "vitest";
import { createSearch, WAR_DECKS, type CardId, type Collection, type SlotRule } from "../src/engine/index.ts";
import { randomCollections, slotsAreValid } from "./collections.ts";
import { engine } from "./helpers.ts";

const { catalog } = engine;
const COLLECTIONS = 100;
/** One test file per part, so the parts run next to each other. */
const PARTS = 4;

/** Every rule for four war decks, checked from the cards alone and apart from the search. */
export function followsWarRules(decks: readonly { deck: { cards: readonly CardId[]; forms: Readonly<Record<string, "evolution" | "hero">> } }[], mine: Collection, open = 3) {
  expect(decks).toHaveLength(WAR_DECKS);
  expect(new Set(decks.flatMap((d) => d.deck.cards)).size).toBe(32);
  for (const { deck } of decks) {
    for (const card of deck.cards) expect(mine.has(card)).toBe(true);
    expect(engine.check(deck, { collection: mine })).toEqual([]);
    expect(slotsAreValid(deck, open)).toBe(true);
  }
}

/** Counted here on its own: what a collection needs before four decks can exist. */
function possible(mine: Collection, slots: readonly SlotRule[]): boolean {
  const perDeck = slots.filter((s) => s.name !== "evolution").length;
  const count = (test: (roles: readonly string[]) => boolean) => {
    const cards = [...mine.keys()].map((id) => catalog.get(id)!).filter((c) => c.roles.length && test(c.roles));
    const champions = cards.filter((c) => c.rarity === "champion").length;
    return cards.length - champions + Math.min(champions, perDeck * WAR_DECKS);
  };
  return count(() => true) >= 32 && count((r) => r.includes("win-condition")) >= 4 && count((r) => r.includes("small-spell") || r.includes("big-spell")) >= 4 && count((r) => r.includes("anti-air")) >= 8;
}

export const testWarPart = (part: number) =>
  it(`makes four decks from a random collection or says why not, part ${part + 1} of ${PARTS}`, { timeout: 120_000 }, () => {
    const all = randomCollections().slice(0, COLLECTIONS).filter((_, n) => n % PARTS === part);
    expect(all).toHaveLength(COLLECTIONS / PARTS);
    const outcomes = all.map(({ mine, slots }) => {
      const result = createSearch(engine, { collection: mine, slots }).war();
      expect("decks" in result).toBe(possible(mine, slots));
      if ("decks" in result) followsWarRules(result.decks, mine, slots.length);
      else {
        expect(result.short.length).toBeGreaterThan(0);
        for (const s of result.short) expect(s.have).toBeLessThan(s.want);
      }
      return "decks" in result;
    });
    // Both outcomes have to come up, or this proves little.
    expect(new Set(outcomes).size).toBe(2);
  });
