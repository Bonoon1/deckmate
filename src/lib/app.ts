import { createRuleChat } from "../chat/respond.ts";
import {
  buildCollection,
  createEngine,
  createSearch,
  formsFromFlag,
  type ApiPlayerCard,
  type Deck,
  type Form,
} from "../engine/index.ts";
import { sampleEngineData, samplePlayer } from "./sample.ts";

/** One engine for the whole app, so the same deck always gets the same numbers. */
export const engine = createEngine(sampleEngineData);
export const collection = buildCollection(samplePlayer.cards);
export const search = createSearch(engine, { collection });
export const ruleChat = createRuleChat(engine, search);

/** A deck exactly as it was played, without rearranging anything. */
export function playedDeck(cards: readonly ApiPlayerCard[]): Deck {
  const forms: Record<string, Form> = {};
  for (const c of cards) {
    const [form] = formsFromFlag(c.evolutionLevel);
    if (form) forms[c.id] = form;
  }
  return { cards: cards.map((c) => c.id), forms };
}

/** "Hog Rider deck": named after the first win condition. */
export function deckName(deck: Deck): string {
  const main = deck.cards.find((id) => engine.catalog.get(id)?.roles.includes("win-condition")) ?? deck.cards[0];
  return main === undefined ? "Empty deck" : `${engine.cardName(main)} deck`;
}
