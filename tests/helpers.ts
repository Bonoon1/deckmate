import { buildCollection, createEngine, createSearch, type Collection } from "../src/engine/index.ts";
import { sampleEngineData, samplePlayer } from "../src/lib/sample.ts";

export const engine = createEngine(sampleEngineData);
export const collection: Collection = buildCollection(samplePlayer.cards);
export const search = createSearch(engine, { collection });

const byName = new Map([...engine.catalog.values()].map((c) => [c.name, c.id]));
export const id = (name: string): number => {
  const found = byName.get(name);
  if (found === undefined) throw new Error(`No card called ${name}`);
  return found;
};
export const ids = (list: string) => list.split(", ").map(id);
