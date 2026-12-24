import { buildCollection, createEngine, createSearch, type Collection, type Deck } from "../src/engine/index.ts";
import { sampleEngineData, samplePlayer } from "../src/lib/sample.ts";

export const engine = createEngine(sampleEngineData);
export const collection: Collection = buildCollection(samplePlayer.cards);
export const search = createSearch(engine, { collection });

const ABOUT_ROLES = ["no-win-condition", "no-spell", "anti-air"];
/** Rules a deck of the app breaks. One about roles does not count for a popular deck, because people do play those. */
export const broken = (deck: Deck, options: Parameters<typeof engine.check>[1] = {}, by = engine) =>
  by.check(deck, options).filter((i) => !by.played(deck.cards) || !ABOUT_ROLES.includes(i.code));

const byName = new Map([...engine.catalog.values()].map((c) => [c.name, c.id]));
export const id = (name: string): number => {
  const found = byName.get(name);
  if (found === undefined) throw new Error(`No card called ${name}`);
  return found;
};
export const ids = (list: string) => list.split(", ").map(id);
