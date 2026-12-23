import { expect, it } from "vitest";
import { createSearch, preference, PRIORITY_KEYS } from "../src/engine/index.ts";
import { collection, engine, search } from "./helpers.ts";
import { HOG, movesTheRightWay } from "./tools.ts";

it.each(["elixir", "cycle"] as const)("%s: a higher priority moves the decks the right way", { timeout: 60_000 }, movesTheRightWay);

it("covers every figure in one of the three files", () => expect([...PRIORITY_KEYS]).toEqual(["elixir", "cycle", "consistency", "confidence", "attackDefence", "f2p"]));

it("only changes the order, never a figure", () => {
  const m = search.build(HOG)!.metrics;
  expect(preference(m)).toBe(0);
  expect(preference(m, { elixir: "none" })).toBe(0);
  const picky = createSearch(engine, { collection, priorities: { elixir: "high", f2p: "high" } });
  expect(picky.build(HOG)!.metrics).toEqual(m);
});
