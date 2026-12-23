/**
 * Generates the made-up data in data/sample: a model, known decks, a player and
 * battles. None of these numbers come from real games. Run: npm run sample-data
 */
import { readFileSync, writeFileSync } from "node:fs";
import { buildCatalog } from "../src/engine/levels.ts";
import { pairKey } from "../src/engine/model.ts";
import { createEngine } from "../src/engine/engine.ts";
import { seededRandom } from "../src/engine/search.ts";
import type { ApiCard, Card, Role, RoleTable, Weights } from "../src/engine/types.ts";

const dir = new URL("../data/", import.meta.url);
const read = <T>(file: string): T => JSON.parse(readFileSync(new URL(file, dir), "utf8"));
const write = (file: string, value: unknown, space?: number) =>
  writeFileSync(new URL(`sample/${file}`, dir), JSON.stringify(value, null, space) + "\n");

const apiCards = read<{ items: ApiCard[] }>("sample/cards.json").items;
const roles = read<RoleTable>("card-roles.json");
const catalog = buildCatalog(apiCards, roles);
const cards = [...catalog.values()];
const random = seededRandom(20261222);
const noise = (size: number) => (random() + random() + random() - 1.5) * size;
const round = (x: number) => Math.round(x * 1000) / 1000;
const between = (a: number, b: number) => Math.floor(a + random() * (b - a + 1));

const DECKS: [string, string][] = [
  ["Hog Cycle", "Hog Rider, Musketeer, Ice Golem, Ice Spirit, Skeletons, Cannon, Fireball, The Log"],
  ["Hog Earthquake", "Hog Rider, Firecracker, Mighty Miner, Tesla, Skeletons, Electro Spirit, Earthquake, The Log"],
  ["Log Bait", "Goblin Barrel, Princess, Goblin Gang, Knight, Inferno Tower, Ice Spirit, Rocket, The Log"],
  ["X-Bow Siege", "X-Bow, Tesla, Archers, Knight, Skeletons, Electro Spirit, Fireball, The Log"],
  ["P.E.K.K.A Bridge", "P.E.K.K.A, Battle Ram, Bandit, Royal Ghost, Magic Archer, Electro Wizard, Fireball, Zap"],
  ["Golem Night Witch", "Golem, Night Witch, Baby Dragon, Lumberjack, Mega Minion, Tornado, Lightning, Barbarian Barrel"],
  ["Lava Hound Balloon", "Lava Hound, Balloon, Mega Minion, Skeleton Dragons, Tombstone, Guards, Fireball, Zap"],
  ["Miner Control", "Miner, Wall Breakers, Bats, Musketeer, Valkyrie, Bomb Tower, Poison, The Log"],
  ["Royal Giant Fisherman", "Royal Giant, Fisherman, Hunter, Phoenix, Electro Spirit, Skeletons, Lightning, The Log"],
  ["Graveyard Control", "Graveyard, Baby Dragon, Ice Wizard, Knight, Tombstone, Poison, Tornado, Barbarian Barrel"],
  ["Royal Hogs Split", "Royal Recruits, Royal Hogs, Flying Machine, Goblin Cage, Zappies, Fireball, Arrows, Barbarian Barrel"],
  ["Mega Knight Bait", "Mega Knight, Skeleton Barrel, Goblin Gang, Bats, Inferno Dragon, Miner, Spear Goblins, Zap"],
  ["Giant Double Prince", "Giant, Prince, Dark Prince, Electro Wizard, Mega Minion, Musketeer, Arrows, Zap"],
  ["Mortar Miner", "Mortar, Miner, Knight, Dart Goblin, Goblin Gang, Bats, Fireball, The Log"],
  ["Goblin Giant Sparky", "Goblin Giant, Sparky, Mini P.E.K.K.A, Electro Wizard, Dark Prince, Mega Minion, Rage, Zap"],
  ["Electro Giant Tornado", "Electro Giant, Golden Knight, Phoenix, Baby Dragon, Tombstone, Tornado, Lightning, Barbarian Barrel"],
  ["Balloon Miner", "Balloon, Miner, Ice Golem, Musketeer, Bomb Tower, Skeletons, Giant Snowball, Barbarian Barrel"],
  ["Goblin Drill Poison", "Goblin Drill, Knight, Firecracker, Tesla, Wall Breakers, Skeletons, Poison, The Log"],
  ["Ram Rider Mega Knight", "Ram Rider, Mega Knight, Bandit, Electro Wizard, Flying Machine, Goblin Cage, Fireball, Zap"],
  ["Three Musketeers", "Three Musketeers, Battle Ram, Elixir Collector, Ice Golem, Royal Ghost, Goblin Gang, Minions, Barbarian Barrel"],
  ["Hog Mega Knight", "Hog Rider, Mega Knight, Wizard, Skeleton Army, Inferno Tower, Minions, Fireball, Zap"],
  ["Boss Bandit Ram", "Battle Ram, Boss Bandit, Magic Archer, Royal Ghost, Electro Wizard, Goblin Cage, Poison, The Log"],
  ["Queen Hogs", "Royal Hogs, Archer Queen, Flying Machine, Skeletons, Electro Spirit, Goblin Cage, Earthquake, Barbarian Barrel"],
  ["Giant Graveyard", "Giant, Graveyard, Musketeer, Mega Minion, Guards, Bowler, Arrows, Barbarian Barrel"],
];
const byName = new Map(cards.map((c) => [c.name, c]));
const idOf = (name: string) => {
  const card = byName.get(name);
  if (!card) throw new Error(`Unknown card in sample deck: ${name}`);
  return card.id;
};
const metaDecks = DECKS.map(([name, list]) => ({
  name,
  cards: list.split(", ").map(idOf),
  games: between(180, 2600),
  wins: 0,
}));

const has = (c: Card, ...r: Role[]) => r.some((x) => c.roles.includes(x));
const heavy = (c: Card) => c.roles.includes("tank") && (c.elixir ?? 0) >= 5;

const base: Weights = {};
for (const c of cards) base[c.id] = round(noise(0.1) - (has(c, "support-spell") ? 0.08 : 0));

const pairs: Weights = {};
const matchups: Weights = {};
const edge = (a: Card, b: Card) => {
  let x = 0;
  if (has(a, "building") && has(b, "building-targeter")) x += 0.13;
  if (has(a, "splash", "small-spell") && has(b, "swarm")) x += 0.09;
  if (has(a, "tank-killer") && heavy(b)) x += 0.13;
  if (has(a, "anti-air") && has(b, "flying")) x += 0.06;
  if (has(a, "big-spell") && b.type === "building") x += 0.06;
  if (has(a, "swarm") && has(b, "tank-killer")) x += 0.05;
  return x;
};
for (let i = 0; i < cards.length; i++)
  for (let j = i + 1; j < cards.length; j++) {
    const a = cards[i]!;
    const b = cards[j]!;
    const key = pairKey(a.id, b.id);
    const both = (...r: Role[]) => has(a, ...r) && has(b, ...r);
    const mixed = (r: Role, s: Role) => (has(a, r) && has(b, s)) || (has(a, s) && has(b, r));
    let p = noise(0.03);
    if (both("win-condition")) p -= 0.09;
    if (both("building")) p -= 0.16;
    if (both("big-spell")) p -= 0.18;
    if (both("small-spell")) p -= 0.08;
    if (both("support-spell")) p -= 0.15;
    if (heavy(a) && heavy(b)) p -= 0.2;
    if ((a.elixir ?? 0) >= 5 && (b.elixir ?? 0) >= 5) p -= 0.08;
    if (mixed("big-spell", "small-spell")) p += 0.09;
    if (mixed("win-condition", "cycle")) p += 0.03;
    if (metaDecks.some((d) => d.cards.includes(a.id) && d.cards.includes(b.id))) p += 0.04;
    if (Math.abs(p) >= 0.02) pairs[key] = round(p);
    const m = edge(a, b) - edge(b, a);
    if (m) matchups[key] = round(m + noise(0.02));
  }

const forms: Weights = {};
for (const c of cards)
  for (const f of c.forms) forms[`${c.id}:${f}`] = round(0.05 + random() * 0.1);

const support = { cards: {} as Weights, pairs: {} as Weights };
for (const d of metaDecks)
  d.cards.forEach((a, i) => {
    support.cards[a] = (support.cards[a] ?? 0) + d.games;
    for (const b of d.cards.slice(i + 1)) {
      const key = pairKey(a, b);
      support.pairs[key] = (support.pairs[key] ?? 0) + d.games;
    }
  });
for (let i = 0; i < cards.length; i++)
  for (let j = i + 1; j < cards.length; j++) {
    const key = pairKey(cards[i]!.id, cards[j]!.id);
    if (!support.pairs[key] && random() < 0.4) support.pairs[key] = between(5, 160);
  }

const model = {
  formatVersion: 1 as const,
  sample: true,
  version: "sample-1",
  trainedAt: "2026-12-22",
  members: [
    { name: "cards", share: 0.2, cards: base },
    { name: "cards+pairs", share: 0.3, cards: base, forms, pairs },
    { name: "cards+pairs+matchups", share: 0.5, cards: base, forms, pairs, matchups },
  ],
  levelWeight: null,
  ratingWeight: null,
  support,
  evaluation: null,
};

const engine = createEngine({ cards: apiCards, roles, model, metaDecks });
for (const { meta, deck } of engine.metaDecks)
  meta.wins = Math.round((meta.games * engine.metrics(deck).winRate) / 100);
write("model.json", model);
write("meta-decks.json", metaDecks, 1);

const MISSING = ["Boss Bandit", "Goblinstein", "Rune Giant", "Sparky", "Lava Hound", "Magic Archer", "Monk", "Three Musketeers", "Goblin Machine", "Mother Witch"];
const owned = apiCards
  .filter((c) => !MISSING.includes(c.name))
  .map((c) => {
    const game = Math.min(16, Math.max(17 - c.maxLevel, between(12, 15)));
    const flag = (c.maxEvolutionLevel ?? 0) & (random() < 0.55 ? 3 : random() < 0.5 ? 1 : 0);
    return {
      name: c.name,
      id: c.id,
      level: game - (16 - c.maxLevel),
      maxLevel: c.maxLevel,
      ...(c.maxEvolutionLevel ? { maxEvolutionLevel: c.maxEvolutionLevel } : {}),
      ...(flag ? { evolutionLevel: flag } : {}),
      rarity: c.rarity,
      count: between(0, 900),
      ...(c.elixirCost === undefined ? {} : { elixirCost: c.elixirCost }),
    };
  });
// Make sure the sample shows an evolution and a hero in use.
for (const [name, flag] of [["Skeletons", 1], ["Musketeer", 3], ["Tesla", 1], ["Knight", 3]] as const)
  owned.find((c) => c.name === name)!.evolutionLevel = flag;

const collection = new Map(owned.map((c) => [c.id, c]));
const played = (cardIds: readonly number[], formsUsed: Readonly<Record<string, string>>) =>
  cardIds.map((id) => {
    const c = collection.get(id) ?? apiCards.find((x) => x.id === id)!;
    const flag = { evolution: 1, hero: 2 }[formsUsed[id] ?? ""];
    return {
      name: c.name,
      id,
      level: "level" in c ? c.level : c.maxLevel - 2,
      maxLevel: c.maxLevel,
      rarity: c.rarity,
      ...(c.elixirCost === undefined ? {} : { elixirCost: c.elixirCost }),
      ...(flag ? { evolutionLevel: flag } : {}),
    };
  });
const tower = [{ name: "Tower Princess", id: 159000000, level: 14, maxLevel: 16, rarity: "common" }];
const mine = engine.metaDecks[0]!.deck;
const myForms = { [idOf("Skeletons")]: "evolution", [idOf("Musketeer")]: "hero" };

let clock = Date.UTC(2026, 11, 21, 20, 40);
const battles = Array.from({ length: 12 }, (_, i) => {
  const enemy = engine.metaDecks[between(1, engine.metaDecks.length - 1)]!.deck;
  const won = random() * 100 < engine.predict(mine, enemy);
  const [win, lose] = [between(1, 3), 0];
  const time = new Date((clock -= between(5, 95) * 60_000));
  const ranked = i % 3 !== 2;
  const change = between(26, 33) * (won ? 1 : -1);
  const side = (name: string, crowns: number, deck: unknown, trophyChange: number) => ({
    tag: `#SAMPLE${name === "Sample Player" ? "" : i + 1}`,
    name,
    crowns,
    ...(ranked ? {} : { startingTrophies: 7600, trophyChange }),
    cards: deck,
    supportCards: tower,
    elixirLeaked: round(random() * 5),
  });
  return {
    type: ranked ? "pathOfLegend" : "PvP",
    leagueNumber: ranked ? 4 : 1,
    battleTime: time.toISOString().replace(/[-:]/g, ""),
    gameMode: ranked ? { id: 72000464, name: "Ranked1v1_NewArena2" } : { id: 72000006, name: "Ladder" },
    deckSelection: "collection",
    team: [side("Sample Player", won ? win : lose, played(mine.cards, myForms), change)],
    opponent: [side(`Sample Opponent ${i + 1}`, won ? lose : win, played(enemy.cards, enemy.forms), -change)],
  };
});

write(
  "player.json",
  {
    tag: "#SAMPLE",
    name: "Sample Player",
    expLevel: 52,
    trophies: 7630,
    bestTrophies: 7815,
    arena: { id: 54000141, name: "Magic Academy", rawName: "Arena_L15" },
    currentPathOfLegendSeasonResult: { leagueNumber: 4, trophies: 0, rank: null },
    cards: owned,
    supportCards: tower,
    // Like the real API: in slot order, with every form the player owns.
    currentDeck: played([...Object.keys(myForms).map(Number), ...mine.cards.filter((id) => !(id in myForms))], {}).map((c) => ({
      ...c,
      ...(({ evolutionLevel }) => (evolutionLevel ? { evolutionLevel } : {}))(owned.find((o) => o.id === c.id)!),
    })),
  },
  1,
);
write("battlelog.json", battles, 1);

/** Made-up use and wins per card, in the shape of the collected stats. */
function sampleMode(battles: number, places: [league: number | null, from: number, to: number | null, games: number][]) {
  const decks = [...engine.metaDecks].sort((a, b) => b.meta.games - a.meta.games);
  const total = decks.reduce((n, d) => n + d.meta.games, 0);
  const periods = [1, 7, 30].map((days) => {
    const inPeriod = Math.round((battles * days) / 30);
    const list = cards.map((c) => {
      const share = decks.reduce((n, d) => n + (d.meta.cards.includes(c.id) ? (0.6 * d.meta.games) / total : 0), 0) + 0.03;
      const uses = Math.max(1, Math.round(2 * inPeriod * share * (0.9 + random() * 0.2)));
      return [c.id, uses, Math.round(uses * (0.5 + noise(0.06)))];
    });
    return { days, battles: inPeriod, cards: list };
  });
  /** At each height the same decks are popular in another order. */
  const heights = places.map(([league, from, to, games], place) => ({
    league, from, to, games,
    decks: decks
      .map(({ meta, deck }, i) => {
        const share = 1 + ((i * 7 + place * 11) % decks.length);
        const played = Math.round((games * 0.6 * share) / ((decks.length * (decks.length + 1)) / 2));
        return { cards: deck.cards, forms: deck.forms, games: played, wins: Math.round((played * meta.wins) / meta.games) };
      })
      .sort((a, b) => b.games - a.games),
  }));
  return {
    battles,
    from: "2026-11-22T06:00:00Z",
    to: "2026-12-22T05:10:00Z",
    periods,
    // The known decks together make up 60% of what is played.
    decks: decks.map(({ meta, deck }) => {
      const games = Math.round((meta.games / total) * 2 * battles * 0.6);
      return { cards: deck.cards, forms: deck.forms, games, wins: Math.round((games * meta.wins) / meta.games) };
    }),
    heights,
  };
}
/** 2v2: every known deck next to the one three places on, each in its own forms. */
const duoDecks = engine.metaDecks.map(({ deck }) => ({ cards: deck.cards, forms: deck.forms }));
const duo = {
  battles: 3000,
  days: 7,
  recent: 2400,
  level: 11,
  teams: duoDecks.map((deck, i) => [deck, duoDecks[(i + 3) % duoDecks.length]]),
  decks: duoDecks.map((deck, i) => ({ ...deck, games: 90 - i, wins: Math.round((90 - i) * 0.52) })),
};

write("stats.json", {
  formatVersion: 1,
  sample: true,
  updatedAt: "2026-12-22T05:20:00Z",
  collectingSince: "2026-11-22T06:00:00Z",
  modes: {
    ranked: sampleMode(24000, [[4, 0, null, 3000], [7, 2000, 2400, 9000], [7, 2400, null, 30000]]),
    // The sample player has 7,630 trophies, where too little was collected.
    ladder: sampleMode(9000, [[null, 7000, 8000, 300], [null, 8000, 9000, 1400], [null, 13000, null, 12000]]),
  },
  duo,
});

const rates = engine.metaDecks.map(({ deck, meta }) => ({ name: meta.name, ...engine.metrics(deck) }));
console.table(rates.map((r) => ({ name: r.name, win: r.winRate.toFixed(1), cons: r.consistency.toFixed(0), conf: r.confidence.toFixed(0), ad: r.attackDefence.toFixed(0), f2p: r.f2p.toFixed(0), score: r.score.toFixed(1) })));
