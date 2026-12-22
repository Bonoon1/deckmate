/** A local stand-in for the game API and the collected stats. All data is made up. */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const read = (file: string) => JSON.parse(readFileSync(new URL(`../../data/sample/${file}`, import.meta.url), "utf8"));
const [cards, player, battles, stats] = ["cards.json", "player.json", "battlelog.json", "stats.json"].map(read);

const icon = (name: string) => `https://api-assets.clashroyale.com/cards/300/${name}.png`;
for (const c of cards.items)
  c.iconUrls = { medium: icon(c.id), evolutionMedium: icon(`${c.id}-evo`), heroMedium: icon(`${c.id}-hero`) };
const brandNew = { name: "Brand New Card", id: 26999999, maxLevel: 14, elixirCost: 4, rarity: "rare", iconUrls: { medium: icon("new") } };
cards.items.push(brandNew);
player.cards.push({ ...brandNew, level: 14 });
battles[0].type = "trail";
battles[1].team[0].cards.push(...battles[2].team[0].cards);
battles[1].type = "riverRaceDuel";

/** Tag -> what the API answers for it. */
const PLAYERS: Record<string, object | number> = {
  "#2PYLQ": { ...player, tag: "#2PYLQ", name: "Mock Player" },
  "#2PYLL": { ...player, tag: "#2PYLL", name: "Unfinished Deck", currentDeck: player.currentDeck.slice(0, 5), cards: player.cards.slice(0, 20) },
  "#22222": 403,
  "#88888": 429,
  "#99999": 503,
};

createServer((request, response) => {
  const path = decodeURIComponent(request.url ?? "");
  const send = (body: unknown, status = 200) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  };
  if (path === "/stats.json") return send({ ...stats, sample: false });
  if (request.headers.authorization !== "Bearer e2e-key") return send({ reason: "accessDenied" }, 403);
  if (path === "/v1/cards") return send(cards);
  const match = /^\/v1\/players\/(#\w+)(\/battlelog)?$/.exec(path);
  const found = match ? PLAYERS[match[1]!] : undefined;
  if (typeof found === "number") return send({ reason: "x" }, found);
  if (!found) return send({ reason: "notFound" }, 404);
  send(match![2] ? battles : found);
}).listen(3199);
