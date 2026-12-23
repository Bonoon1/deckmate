/** A local stand-in for the game API, Gemini and the collected stats. All data is made up. */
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

/** The state before there are enough battles: a trial run, but no model. */
const training = {
  formatVersion: 1, checkedAt: "2026-12-22T05:30:00Z", battles: 12345, needed: 20000, live: false, reason: "not-enough-data",
  evaluation: {
    accuracy: 0.561, baselineAccuracy: 0.524, logLoss: 0.681, baselineLogLoss: 0.692, trainGames: 9345, testGames: 3000,
    testFrom: "2026-12-21T00:01:00Z", testTo: "2026-12-22T05:10:00Z", unseenDecks: { games: 1400, accuracy: 0.557 },
    modes: { ranked: { games: 2200, accuracy: 0.558 }, ladder: { games: 800, accuracy: 0.569 } },
    calibration: [{ predicted: 0.512, actual: 0.505, games: 900 }, { predicted: 0.561, actual: 0.572, games: 1200 }, { predicted: 0.662, actual: 0.631, games: 900 }],
  },
};

/** Tag -> what the API answers for it. */
const PLAYERS: Record<string, object | number> = {
  "#2PYLQ": { ...player, tag: "#2PYLQ", name: "Mock Player" },
  "#2PYLL": { ...player, tag: "#2PYLL", name: "Unfinished Deck", currentDeck: player.currentDeck.slice(0, 5), cards: player.cards.slice(0, 20) },
  "#22222": 403,
  "#88888": 429,
  "#99999": 503,
};

interface AiRequest {
  input: string;
  tools?: { name: string }[];
}
/** What Gemini answers. The question decides how well it behaves. */
function gemini({ input, tools }: AiRequest): object | number {
  const { message, data } = JSON.parse(input) as { message: string; data?: string };
  const call = (name: string, args: object) => ({ status: "requires_action", steps: [{ type: "thought", signature: "x" }, { type: "function_call", id: "1", name, arguments: args }] });
  if (message.includes("limit")) return 429;
  if (tools?.[0]?.name === "test_ideas") {
    // Any swap of a card that is not fixed; the app decides whether it is allowed.
    const deck = /^Deck "Current deck": ([^.]+(?:\.[A-Z])*[^.]*)\. Predicted/m.exec(data!)![1]!.replace(/ \((?:Evolution|Hero)\)/g, "").split(", ");
    const out = deck.find((c) => !/Hog Rider|Tesla/.test(c) && !/spell|anti-air/.test(new RegExp(`^${c}: .*`, "m").exec(data!)?.[0] ?? ""))!;
    const into = ["Valkyrie", "Musketeer", "Mini P.E.K.K.A", "Wizard"].filter((c) => !deck.includes(c));
    return call("test_ideas", {
      analysis: message.includes("wrong") ? "This deck wins 99.9% of its games." : "Hog Rider is the way you win here, and Tesla keeps tanks away from your towers.",
      ideas: into.map((c) => ({ remove: [out], add: [c], explanation: `${c} defends well next to Tesla. Place it behind your tower and let Hog Rider follow. You give up some speed for that.` })),
    });
  }
  if (tools) return message.includes("?") ? call("answer_question", { language: "en" }) : call("build_deck", { language: "en", cards: ["Hog Rider", "Tesla"] });
  const text = "Tesla pulls tanks away from your towers. Place it in the middle and defend first.";
  return { status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text }] }] };
}

createServer((request, response) => {
  const path = decodeURIComponent(request.url ?? "");
  const send = (body: unknown, status = 200) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  };
  if (path === "/stats.json") return send({ ...stats, sample: false });
  if (path === "/training.json") return send(training);
  if (path.startsWith("/gemini/")) {
    if (request.headers["x-goog-api-key"] !== "e2e-gemini-key") return send({ error: { code: "permission_denied" } }, 403);
    if (path.startsWith("/gemini/models/")) return send({ name: "models/x" });
    let body = "";
    request.on("data", (part) => (body += part));
    request.on("end", () => {
      const answer = gemini(JSON.parse(body));
      if (typeof answer === "number") send({ error: { code: "quota_exceeded" } }, answer);
      else send(answer);
    });
    return;
  }
  if (request.headers.authorization !== "Bearer e2e-key") return send({ reason: "accessDenied" }, 403);
  if (path === "/v1/cards") return send(cards);
  const match = /^\/v1\/players\/(#\w+)(\/battlelog)?$/.exec(path);
  const found = match ? PLAYERS[match[1]!] : undefined;
  if (typeof found === "number") return send({ reason: "x" }, found);
  if (!found) return send({ reason: "notFound" }, 404);
  send(match![2] ? battles : found);
}).listen(3199);
