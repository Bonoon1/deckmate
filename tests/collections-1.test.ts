import { expect, it } from "vitest";
import { isLarge, randomCollections, testPart } from "./collections.ts";

testPart(0);

it("has enough large collections for the parts to mean something", () => {
  const all = randomCollections();
  expect(all).toHaveLength(200);
  expect(all.filter(isLarge).length).toBeGreaterThan(30);
});
