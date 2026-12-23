import { describe, expect, it } from "vitest";
import { createSearch, type CardId, type Deck, type Search } from "../src/engine/index.ts";
import { collection, engine, id, ids, search } from "./helpers.ts";
import { follows, free, HOG, known } from "./tools.ts";

const owned = [...collection.keys()];

/** Every deck each tool gives for one player. */
function everything(s: Search): Deck[] {
  const finished = [1, 4, 6].flatMap((n) => {
    const r = s.finish(HOG.slice(0, n));
    return "failure" in r ? [] : r.decks;
  });
  const base = s.build(HOG)!;
  const around = s.buildAround({ locked: ids("Hog Rider, Tesla") });
  return [
    ...s.recommend().decks, ...finished, ...s.counter(known.slice(0, 2)), ...("failure" in around ? [] : [around]),
    ...[s.improve(base), s.cheaper(base), s.without(base, ids("Fireball"))].flatMap((d) => d ?? []),
  ].map((d) => d.deck);
}

describe("excluded cards", () => {
  it("never come back in any deck, whichever tool makes it", { timeout: 60_000 }, () => {
    // The cards the app likes most without this wish.
    const often = new Map<CardId, number>();
    for (const d of everything(search)) for (const c of d.cards) often.set(c, (often.get(c) ?? 0) + 1);
    const liked = [...often].filter(([c]) => !HOG.includes(c) && c !== id("Tesla")).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([c]) => c);
    const strict = createSearch(engine, { collection, excluded: liked });
    const decks = everything(strict);
    expect(decks.length).toBeGreaterThan(8);
    for (const d of decks) follows(d, liked);
    for (const s of strict.swaps(free(HOG))) expect(liked).not.toContain(s.in);
    expect(strict.pool().some((c) => liked.includes(c))).toBe(false);
  });
  it("go first when they are in a deck, and stay only when the player puts them in", () => {
    const strict = createSearch(engine, { collection, excluded: ids("Cannon, The Log") });
    const base = strict.build(HOG)!;
    expect(strict.swaps(base.deck).slice(0, 2).map((s) => s.out).toSorted()).toEqual(ids("Cannon, The Log").toSorted());
    for (const better of [strict.improve(base), strict.cheaper(base), strict.without(base, ids("Fireball"))])
      for (const c of ids("Cannon, The Log")) expect(better?.deck.cards ?? []).not.toContain(c);
    const asked = strict.finish(ids("Cannon, Hog Rider"));
    if ("failure" in asked) throw new Error(asked.failure);
    for (const d of asked.decks) {
      expect(d.deck.cards).toContain(id("Cannon"));
      expect(d.deck.cards).not.toContain(id("The Log"));
    }
  });
  it("can leave too little for any deck", () => {
    const { decks, notes } = createSearch(engine, { collection, excluded: owned }).recommend();
    expect(decks).toEqual([]);
    expect(notes.length).toBeGreaterThan(0);
  });
});
