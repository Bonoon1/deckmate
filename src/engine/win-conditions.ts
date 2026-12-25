import { popularity } from "./heights.ts";
import { compileField } from "./model.ts";
import type { CardId, Deck, MetaDeck, ModelFile } from "./types.ts";

export interface PlayedDeck {
  deck: Deck;
  meta: MetaDeck;
}

/**
 * Popular decks are counted, but everything else comes from a sample, and only that part
 * can be off. So a sampled deck tells more when a larger part of the people with a card
 * play a popular deck. From this many on, decks from other heights made nothing better.
 *
 * Measured on 2026-12-25 with battles the model never saw. With the decks of one height
 * alone, a win rate against one win condition was 4.3 points off on Trophy Road and 2.9 in
 * league 1 to 5, about as much as win conditions really differ. The nearest heights halve that.
 */
const ENOUGH_DECKS = 25;
/** With fewer than this at every height together, a figure would mostly be luck. */
const LEAST_DECKS = 5;
/** When the sample has nobody with a card, this many people with popular decks are enough. */
const LEAST_PEOPLE = 100;

/**
 * Works out how a deck does against everyone who plays a certain card. `heights` holds
 * what is played at each height, the player's own first and then the nearest ones. A
 * height only joins as long as there are too few decks with the card.
 */
export function compileCards(model: ModelFile, heights: readonly (readonly PlayedDeck[])[], cards: readonly CardId[]) {
  const rows = cards.flatMap((card) => {
    const decks: PlayedDeck[] = [];
    let people = 0;
    /** The decks from the sample, and the people they stand for. */
    let sample = 0;
    let unsure = 0;
    const tell = () => (sample ? sample / (unsure / people) ** 2 : people >= LEAST_PEOPLE ? Infinity : 0);
    for (const height of heights) {
      if (tell() >= ENOUGH_DECKS) break;
      for (const played of height) {
        const n = popularity(played.meta);
        if (!n || !played.deck.cards.includes(card)) continue;
        decks.push(played);
        people += n;
        if (played.meta.games) continue;
        sample++;
        unsure += n;
      }
    }
    return tell() >= LEAST_DECKS ? [{ card, decks, people }] : [];
  });
  // A deck with two of the cards counts for both, but is only worked out once.
  const all = [...new Set(rows.flatMap((r) => r.decks))];
  const place = new Map(all.map((played, i) => [played, i]));
  const score = compileField(model, all);
  const parts = rows.map(({ card, decks, people }) => ({ card, at: decks.map((d) => ({ i: place.get(d)!, share: popularity(d.meta) / people })) }));

  /** `lead` is what the deck has in log-odds besides its cards. Chances are 0-1. */
  return (deck: Deck, lead = 0): { card: CardId; chance: number }[] => {
    const { each } = score(deck, lead);
    return parts.map(({ card, at }) => ({ card, chance: at.reduce((n, { i, share }) => n + share * each[i]!, 0) }));
  };
}
