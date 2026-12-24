import { describe, expect, it } from "vitest";
import { askAi, type Post } from "../src/lib/ask.ts";
import { readChoice } from "../src/chat/ai.ts";
import type { Reply } from "../src/chat/respond.ts";
import {
  addDecks, createEngine, createSearch, DECK_SIZE, metaDecksFrom, mostApart, opponentsFor, pastBeginner, seededRandom, sharedCards, WAR_DECKS, withNames,
  type BuiltDeck, type CardId, type Collection, type DeckStat, type HeightStats, type StatsFile,
} from "../src/engine/index.ts";
import { appFor } from "../src/lib/app.ts";
import { findTeams } from "../src/lib/duo.ts";
import type { LiveData } from "../src/lib/live.ts";
import { sampleBattles, sampleEngineData, samplePlayer, sampleStats } from "../src/lib/sample.ts";
import { DEFAULT_SETTINGS } from "../src/lib/settings.ts";
import { EMPTY_CHAT } from "../src/lib/store.ts";
import { engine, id, ids } from "./helpers.ts";

const key = (cards: readonly CardId[]) => cards.toSorted((a, b) => a - b).join();
const played = new Set(engine.metaDecks.map(({ meta }) => key(meta.cards)));
const everything: Collection = new Map([...engine.catalog.values()].filter((c) => c.roles.length).map((c) => [c.id, { id: c.id, level: 14, forms: c.forms }]));
const search = createSearch(engine, { collection: everything, popular: true });
const arePopular = (decks: readonly BuiltDeck[]) => {
  expect(decks.length).toBeGreaterThan(0);
  for (const { deck } of decks) expect(played).toContain(key(deck.cards));
};
const hog = id("Hog Rider");

describe("only popular decks", () => {
  it("come out of every search", () => {
    const { decks, notes } = search.recommend();
    arePopular(decks);
    expect(decks.length).toBeGreaterThan(3);
    expect(decks.every((d) => d.name && !d.experimental)).toBe(true);
    expect(notes).toEqual([]);

    const around = search.buildAround({ locked: [hog] });
    if ("failure" in around) throw new Error(around.failure);
    arePopular([around]);
    expect(around.deck.cards).toContain(hog);
    const finished = search.finish([hog]);
    if ("failure" in finished) throw new Error(finished.failure);
    arePopular(finished.decks);
    for (const d of finished.decks) expect(d.deck.cards).toContain(hog);
    arePopular(search.counter([engine.field[0]!.deck]));
    arePopular(search.starts());
  });

  it("change into another popular deck that is close", () => {
    // One card of a popular deck is another one now, so that popular deck is one swap away.
    let improved = 0;
    for (const { meta } of engine.metaDecks) {
      const other = [...everything.keys()].find((c) => !meta.cards.includes(c) && search.build(meta.cards.with(7, c)));
      const base = other === undefined ? null : search.build(meta.cards.with(7, other));
      if (!base) continue;
      const better = search.improve(base);
      if (better) {
        improved++;
        arePopular([better]);
        expect(sharedCards(better.deck.cards, base.deck.cards)).toBeGreaterThanOrEqual(DECK_SIZE - 3);
        expect(better.metrics.score).toBeGreaterThan(base.metrics.score);
      }
      const cheap = search.cheaper(base);
      if (cheap) arePopular([cheap]);
      const [gone] = meta.cards;
      const without = search.without(base, [gone!]);
      if (without) {
        arePopular([without]);
        expect(without.deck.cards).not.toContain(gone);
      }
    }
    expect(improved).toBeGreaterThan(0);
  });

  it("leave out what the player never wants, and say when there is nothing", () => {
    const picky = createSearch(engine, { collection: everything, popular: true, excluded: [hog] });
    for (const { deck } of picky.recommend().decks) expect(deck.cards).not.toContain(hog);
    // A card the player names is allowed again, just as without this choice.
    expect(picky.buildAround({ locked: [hog] })).toHaveProperty("deck");
    const strange = ids("Hog Rider, Golem, Lava Hound");
    expect(search.finish(strange)).toEqual({ failure: "not-popular", cards: strange });
    const few: Collection = new Map([...everything].slice(0, 12));
    const poor = createSearch(engine, { collection: few, popular: true });
    expect(poor.recommend().decks).toEqual([]);
    expect(poor.recommend().notes.join(" ")).toContain("All decks");
    expect(poor.war()).toEqual({ decks: [] });
  });

  it("share no card in a Clan War, and stay fewer when there are no more", () => {
    const war = search.war();
    if ("short" in war) throw new Error("short");
    arePopular(war.decks);
    expect(war.decks.length).toBeLessThanOrEqual(WAR_DECKS);
    expect(new Set(war.decks.flatMap((d) => d.deck.cards)).size).toBe(war.decks.length * DECK_SIZE);
  });

  it("are picked as well as trying every set would", () => {
    const random = seededRandom(5);
    for (let round = 0; round < 40; round++) {
      const decks = Array.from({ length: 9 }, () => {
        const cards = new Set<number>();
        while (cards.size < DECK_SIZE) cards.add(Math.floor(random() * 34));
        return { deck: { cards: [...cards], forms: {} }, metrics: { score: random() * 40 - 10 } } as unknown as BuiltDeck;
      });
      const value = (d: BuiltDeck) => d.metrics.score;
      const worth = (set: readonly BuiltDeck[]) => set.reduce((n, d) => n + value(d), 0);
      let best: BuiltDeck[] = [];
      for (let mask = 0; mask < 1 << decks.length; mask++) {
        const set = decks.filter((_, i) => mask & (1 << i));
        if (set.length > 3 || new Set(set.flatMap((d) => d.deck.cards)).size < set.length * DECK_SIZE) continue;
        if (set.length > best.length || (set.length === best.length && worth(set) > worth(best))) best = set;
      }
      const found = mostApart(decks, 3, value);
      expect(found).toHaveLength(best.length);
      expect(worth(found)).toBeCloseTo(worth(best), 9);
    }
  });
});

describe("a popular deck that breaks a rule", () => {
  // Only Musketeer hits air here, so the app would never put this deck together itself.
  const thin = ids("Hog Rider, Musketeer, Cannon, Skeletons, Ice Golem, Fireball, The Log, Knight");
  const crowd = { ...sampleEngineData.metaDecks[0]!, name: "Thin air", cards: thin, forms: {}, games: 900, wins: 520, players: 300 };
  const known = createEngine({ ...sampleEngineData, metaDecks: [...sampleEngineData.metaDecks, crowd] });
  const rules = (cards: readonly CardId[]) => known.check({ cards, forms: {} }).map((i) => i.code);

  it("comes out of the search, with the warning", () => {
    expect(rules(thin)).toEqual(["anti-air"]);
    expect([known.played(thin.toReversed()), known.played(thin.with(0, id("Golem")))]).toEqual([300, 0]);
    for (const popular of [true, false]) {
      const own = createSearch(known, { collection: new Map([...everything].filter(([card]) => thin.includes(card))), popular });
      expect(own.recommend().decks.map((d) => [key(d.deck.cards), d.experimental])).toEqual([[key(thin), false]]);
    }
    const only = createSearch(known, { collection: everything, popular: true });
    const found = only.finish(thin.slice(0, 7));
    if ("failure" in found) throw new Error(found.failure);
    expect(found.decks.map((d) => key(d.deck.cards))).toContain(key(thin));
  });

  it("does not let the app break a rule in a deck it makes itself", () => {
    const all = createSearch(known, { collection: everything });
    const finished = all.finish(ids("Hog Rider, Knight"));
    if ("failure" in finished) throw new Error(finished.failure);
    const swaps = all.swaps({ cards: thin, forms: {} });
    expect(swaps.length).toBeGreaterThan(0);
    for (const { cards } of [...all.recommend().decks.map((d) => d.deck), ...finished.decks.map((d) => d.deck), ...swaps.map((s) => s.built.deck)])
      if (!known.played(cards)) expect(rules(cards)).toEqual([]);
  });

  it("keeps its eight cards in a Clan War", () => {
    // Nothing else is known, so all sets of four decks start from this one.
    const alone = createEngine({ ...sampleEngineData, metaDecks: [crowd] });
    const war = createSearch(alone, { collection: everything }).war();
    if ("short" in war) throw new Error("short");
    expect(war.decks.map((d) => new Set(d.deck.cards).size)).toEqual(Array(WAR_DECKS).fill(DECK_SIZE));
    expect(new Set(war.decks.flatMap((d) => d.deck.cards)).size).toBe(WAR_DECKS * DECK_SIZE);
  });

  it("still needs cards that the player has and wants", () => {
    const without = new Map([...everything].filter(([card]) => card !== hog));
    for (const player of [{ collection: without }, { collection: everything, excluded: [hog] }])
      expect(createSearch(known, { ...player, popular: true }).recommend().decks.some((d) => d.deck.cards.includes(hog))).toBe(false);
  });
});

it("gives the most played one of two popular decks that are nearly the same", () => {
  const [first] = sampleEngineData.metaDecks;
  const twin = (players: number) => {
    const other = [...everything.keys()].find((c) => !first!.cards.includes(c) && search.build(first!.cards.with(7, c)))!;
    const twins = [{ ...first!, players: 40 }, { ...first!, name: "Twin", cards: first!.cards.with(7, other), forms: {}, players }];
    const made = createEngine({ ...sampleEngineData, metaDecks: [...twins, ...sampleEngineData.metaDecks.slice(1)] });
    const mine = createSearch(made, { collection: new Map([...everything].filter(([card]) => twins.some((d) => d.cards.includes(card)))), popular: true });
    const [a, b] = twins.map((d) => mine.build(d.cards)!.metrics.score);
    return { found: mine.recommend().decks.map((d) => d.name), scores: [a!, b!], names: [first!.name, "Twin"] };
  };
  for (const players of [3, 4000]) {
    const { found, scores, names } = twin(players);
    const best = scores[0]! >= scores[1]! ? 0 : 1;
    const most = players > 40 ? 1 : 0;
    // A clearly better one still wins; otherwise the one that more people play.
    expect(found).toEqual([names[Math.abs(scores[0]! - scores[1]!) > 1 ? best : most]]);
  }
});

it("counts a deck that is only popular at one height, and no games twice", () => {
  const { modes } = sampleStats!;
  const [listed] = modes.ranked.decks;
  const local = { ...listed!, cards: listed!.cards.with(0, [...engine.catalog.keys()].find((c) => !listed!.cards.includes(c))!), games: 9, wins: 5 };
  const place = { league: null, from: 5000, to: 6000, games: 900 };
  const stats = { ...sampleStats!, modes: { ...modes, ladder: { ...modes.ladder, heights: [{ ...place, decks: [listed!, local] }, { ...place, from: 6000, to: 7000, decks: [local] }] } } };
  const [before, after] = [sampleStats!, stats].map((s) => metaDecksFrom(s, engine.catalog));
  expect(after!.slice(0, before!.length)).toEqual(before);
  expect(after!.slice(before!.length)).toMatchObject([{ cards: local.cards, games: 18, wins: 10 }]);
});

describe("how popular a deck is", () => {
  const { modes } = sampleStats!;
  const [first, second, third] = modes.ranked.decks;
  const at = (from: number, to: number, decks: DeckStat[]) => ({ league: null, from, to, games: 5000, decks });
  const withHeights = (...heights: HeightStats[]): StatsFile => ({ ...sampleStats!, modes: { ranked: { ...modes.ranked, decks: [first!, second!], heights: [] }, ladder: { ...modes.ladder, decks: [first!], heights } } });

  it("goes by people, because one person can fill a list with games", () => {
    const crowd = { ...first!, games: 40, wins: 20, players: 30 };
    const loner = { ...second!, games: 90, wins: 45, players: 3 };
    expect(addDecks([[loner, crowd], [crowd]]).map((d) => [d.games, d.players])).toEqual([[80, 60], [90, 3]]);
    const field = opponentsFor(withHeights(at(8000, 9000, [loner, crowd])), { mode: "ladder", league: null, rating: 8500 })!.decks;
    const rate = (decks: DeckStat[]) => createEngine({ ...sampleEngineData, field: withNames(decks, engine.catalog) }).metrics({ cards: third!.cards, forms: {} }).winRate;
    const [both, a, b] = [field, [crowd], [loner]].map(rate);
    expect(both).toBeCloseTo((30 * a! + 3 * b!) / 33, 6);
  });
  it("leaves out what only beginners play, except for a beginner", () => {
    const stats = withHeights(at(0, 3000, [first!, third!]), at(6000, 7000, [first!]));
    const cards = (beginner: boolean) => metaDecksFrom(stats, engine.catalog, beginner).map((d) => d.cards);
    expect(cards(true)).toEqual([first!, second!, third!].map((d) => d.cards));
    expect(cards(false)).toEqual([first!, second!].map((d) => d.cards));
    expect([4999, 5000].map((rating) => pastBeginner({ mode: "ladder", league: null, rating }))).toEqual([false, true]);
    expect(pastBeginner({ mode: "ranked", league: 1, rating: 0 })).toBe(true);
  });
});

const live: LiveData = { fetchedAt: "2026-12-23T21:00:00Z", player: samplePlayer, battles: sampleBattles, cards: [...sampleEngineData.cards], stats: sampleStats, model: null, training: null };
const app = appFor(live, { ...DEFAULT_SETTINGS, popular: true });
const known = (cards: readonly CardId[]) => app.engine.metaDecks.some(({ meta }) => key(meta.cards) === key(cards));
const textOf = (r: Reply) => r.blocks.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
const decksOf = (r: Reply) => r.blocks.flatMap((b) => (b.type === "deck" ? [b.deck] : []));

it("counts for both decks of a 2v2 team", () => {
  const found = findTeams(app, samplePlayer, null);
  if (!found || "short" in found) throw new Error("no teams");
  const lists = [...app.engine.metaDecks.map(({ meta }) => meta.cards), ...sampleStats!.duo!.decks.map((d) => d.cards)].map(key);
  expect(found.teams.length).toBeGreaterThan(0);
  for (const { deck } of found.teams.flatMap((t) => t.decks)) expect(lists).toContain(key(deck.cards));
});

describe("the chat", () => {
  it.each([
    ["only popular decks please", true],
    ["From now on just give me popular decks", true],
    ["popular decks only", true],
    ["alleen populaire decks", true],
    ["ik wil alleen maar populaire decks", true],
    ["use all decks", false],
    ["Use all decks again", false],
    ["not only popular decks", false],
    ["gebruik alle decks", false],
    ["zoek weer in alle decks", false],
    ["niet alleen populaire decks", false],
  ])("understands: %s", (text, popular) => {
    const reply = app.chat.respond(text);
    expect(reply.intent).toBe("popular");
    expect(reply.settings).toEqual({ popular });
    expect(reply.context.lang).toBe(/alle/.test(text) && !/all /.test(text) ? "nl" : "en");
  });
  it.each(["give me a popular deck", "wat zijn populaire decks", "what are the best decks for me", "geef me goede decks", "why are popular decks good"])("does not take this for a choice: %s", (text) => {
    expect(app.chat.respond(text).settings).toBeUndefined();
  });

  it("gives popular decks, and tells how to change that when it finds none", () => {
    const built = app.chat.respond("build a deck with Hog Rider");
    expect(decksOf(built)).toHaveLength(1);
    expect(known(decksOf(built)[0]!.cards)).toBe(true);
    expect(textOf(built)).toContain("This popular deck fits best");
    const none = app.chat.respond("bouw een deck met Golem en Hog Rider");
    expect(decksOf(none)).toEqual([]);
    expect(textOf(none)).toMatch(/geen populair deck met .*gebruik alle decks/s);
    for (const text of ["best decks for me", "clan war decks"]) for (const { cards } of decksOf(app.chat.respond(text))) expect(known(cards)).toBe(true);
  });

  it("does not ask Gemini for decks that nobody plays", async () => {
    const steps: string[] = [];
    const post: Post = async (_path, body) => {
      const { step } = body as { step: string };
      steps.push(step);
      return step === "choose" ? { data: { choice: { name: "build_deck", arguments: { language: "en", cards: ["Hog Rider"] } } } } : { error: "unexpected" };
    };
    const { reply, note } = await askAi(app, "build a Hog deck", EMPTY_CHAT, post);
    expect(steps).toEqual(["choose"]);
    expect(note).toBe("");
    expect(known(decksOf(reply)[0]!.cards)).toBe(true);
  });

  it("lets Gemini change the choice, but only when it says which", () => {
    const { read } = app.chat;
    for (const on of [true, false]) expect(readChoice({ name: "popular_decks_only", arguments: { language: "nl", on } }, read)?.parsed).toMatchObject({ intent: "popular", popular: on });
    expect(readChoice({ name: "popular_decks_only", arguments: { language: "nl" } }, read)).toBeNull();
  });
});
