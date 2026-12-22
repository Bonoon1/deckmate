import type { Catalog } from "../engine/index.ts";

/** Common player shorthand -> official card name. */
const ALIASES: Record<string, string> = {
  "3m": "Three Musketeers", "3 musketeers": "Three Musketeers",
  aq: "Archer Queen", queen: "Archer Queen",
  archer: "Archers",
  "baby d": "Baby Dragon", "baby drag": "Baby Dragon",
  "barb barrel": "Barbarian Barrel", "barb hut": "Barbarian Hut", barbs: "Barbarians",
  "battle healer": "Battle Healer", healer: "Battle Healer",
  bush: "Suspicious Bush", cage: "Goblin Cage", cart: "Cannon Cart", collector: "Elixir Collector", pump: "Elixir Collector",
  cracker: "Firecracker", fc: "Firecracker",
  "dark p": "Dark Prince", dp: "Dark Prince",
  "dart gob": "Dart Goblin", dartgob: "Dart Goblin",
  drill: "Goblin Drill", "gob drill": "Goblin Drill",
  "e barbs": "Elite Barbarians", ebarbs: "Elite Barbarians",
  "e drag": "Electro Dragon", edrag: "Electro Dragon",
  "e giant": "Electro Giant", egiant: "Electro Giant",
  "e golem": "Elixir Golem", egolem: "Elixir Golem",
  "e spirit": "Electro Spirit", espirit: "Electro Spirit",
  "e wiz": "Electro Wizard", ewiz: "Electro Wizard",
  eq: "Earthquake", exe: "Executioner", fisher: "Fisherman",
  "gob barrel": "Goblin Barrel", "gob gang": "Goblin Gang", "gob giant": "Goblin Giant", gobs: "Goblins",
  gk: "Golden Knight", gy: "Graveyard", hog: "Hog Rider", hogs: "Royal Hogs",
  "ice gol": "Ice Golem", "ice wiz": "Ice Wizard", icewiz: "Ice Wizard", iwiz: "Ice Wizard",
  "inferno d": "Inferno Dragon", "inferno drag": "Inferno Dragon", inferno: "Inferno Tower",
  "lava": "Lava Hound", hound: "Lava Hound", lavahound: "Lava Hound",
  lj: "Lumberjack", log: "The Log", loon: "Balloon",
  "mega minion": "Mega Minion", mk: "Mega Knight", megaknight: "Mega Knight",
  "mini pekka": "Mini P.E.K.K.A", minipekka: "Mini P.E.K.K.A", "mini p": "Mini P.E.K.K.A",
  musk: "Musketeer", musky: "Musketeer", nado: "Tornado", "night w": "Night Witch", nw: "Night Witch",
  pekka: "P.E.K.K.A", recruits: "Royal Recruits", rg: "Royal Giant",
  "royal delivery": "Royal Delivery", delivery: "Royal Delivery",
  ghost: "Royal Ghost", skarmy: "Skeleton Army", "skelly army": "Skeleton Army", "skele army": "Skeleton Army",
  skellies: "Skeletons", skelly: "Skeletons", "skelly king": "Skeleton King", sk: "Skeleton King",
  "skele barrel": "Skeleton Barrel", "skelly barrel": "Skeleton Barrel", "skelly dragons": "Skeleton Dragons",
  snowball: "Giant Snowball", "spear gobs": "Spear Goblins", tomb: "Tombstone", valk: "Valkyrie",
  wallbreakers: "Wall Breakers", wb: "Wall Breakers", wiz: "Wizard", xbow: "X-Bow",
};

/** Lower case, no accents or dots; dashes and other signs become spaces. */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ.'’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return (
    a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i)
  );
}

export type Token = { word: string } | { card: number };

/** Splits a message into plain words and recognised cards, in order. */
export function createCardReader(catalog: Catalog) {
  const names = new Map<string, number>();
  const byName = new Map<string, number>();
  for (const card of catalog.values()) {
    byName.set(card.name, card.id);
    const name = normalise(card.name);
    for (const key of [name, name.replace(/^the /, ""), name.replace(/s$/, ""), `${name}s`])
      if (!names.has(key) || key === name) names.set(key, card.id);
  }
  for (const [alias, name] of Object.entries(ALIASES)) {
    const id = byName.get(name);
    if (id !== undefined) names.set(alias, id);
  }
  const longest = Math.max(...[...names.keys()].map((n) => n.split(" ").length));
  const fuzzy = [...names].filter(([name]) => name.length >= 6 && !name.includes(" "));

  return (text: string): Token[] => {
    const words = normalise(text).split(" ").filter(Boolean);
    const tokens: Token[] = [];
    for (let i = 0; i < words.length; ) {
      let size = Math.min(longest, words.length - i);
      let card: number | undefined;
      for (; size > 0; size--) {
        card = names.get(words.slice(i, i + size).join(" "));
        if (card !== undefined) break;
      }
      const word = words[i]!;
      // Forgive one typing error in longer single-word names.
      if (card === undefined && word.length >= 6)
        card = fuzzy.find(([name]) => name[0] === word[0] && oneEditApart(name, word))?.[1];
      tokens.push(card === undefined ? { word } : { card });
      i += Math.max(1, size);
    }
    return tokens;
  };
}
