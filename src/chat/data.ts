import type { CardId, Deck, GameMode } from "../engine/index.ts";
import type { App } from "../lib/app.ts";
import { percent, whole } from "../lib/format.ts";
import { TEXT } from "./text.ts";

/** The parts of the app the AI gets to see. Names and tags of players are not among them. */
export type AppData = Pick<App, "engine" | "collection" | "search" | "slots" | "predictions" | "stats" | "battles">;

const MODES: [GameMode, string][] = [["ranked", "Ranked"], ["ladder", "Trophy Road"]];
/** Below this a win rate is mostly luck. */
const MIN_USES = 50;
const RECENT_BATTLES = 12;

/** Says how far the figures can be trusted. */
export const sourceNote = ({ predictions }: Pick<App, "predictions">) =>
  predictions === "estimate"
    ? "Predicted win rates and scores are early estimates at equal card levels: the average win rate of the cards, corrected by how that exact deck did. They do not know which cards work well together or counter each other."
    : "Predicted win rates and scores come from a made-up sample model and say nothing about the real game.";

export function deckLine({ engine, collection }: AppData, title: string, deck: Deck): string {
  const cards = deck.cards.map((id) => {
    const form = deck.forms[id];
    return engine.cardName(id) + (form ? ` (${form === "hero" ? "Hero" : "Evolution"})` : "");
  });
  const m = engine.metrics(deck, collection);
  return `Deck "${title}": ${cards.join(", ")}. Predicted win rate ${m.winRate.toFixed(1)}%, score ${m.score.toFixed(1)}, confidence ${m.confidence.toFixed(0)} out of 100, average elixir ${m.averageElixir.toFixed(2)}, cycle ${m.cycle}, attack against defence ${m.attackDefence.toFixed(0)} out of 100, played ${whole(m.exactGames)} times in the collected battles${m.exactGames ? ` and won ${percent(m.exactWins, m.exactGames)}` : ""}.`;
}

export const matchupLines = ({ engine }: AppData, title: string, deck: Deck) =>
  engine.matchups(deck).map((m) => `"${title}" against ${m.name}: predicted win rate ${m.winRate.toFixed(1)}%.`);

/** What each card does, whether the player has it, and how it does in the collected battles. */
export function cardLines({ engine, collection, stats }: AppData, ids: Iterable<CardId>): string[] {
  const seen = MODES.flatMap(([mode, name]) => {
    const longest = stats?.modes[mode].periods.reduce((a, b) => (b.days > a.days ? b : a));
    return longest ? [{ name, longest, cards: new Map(longest.cards.map(([id, uses, wins]) => [id, { uses, wins }])) }] : [];
  });
  return [...ids].flatMap((id) => {
    const card = engine.catalog.get(id);
    if (!card) return [];
    const level = collection.get(id)?.level;
    const results = seen.flatMap(({ name, longest, cards }) => {
      const found = cards.get(id);
      if (!found?.uses) return [];
      const won = found.uses >= MIN_USES ? `, ${name} win rate ${percent(found.wins, found.uses)}` : "";
      return [`${name}: used in ${percent(found.uses, 2 * longest.battles)} of decks${won}`];
    });
    return [
      [
        `${card.name}: ${card.elixir ?? "variable"} elixir`,
        TEXT.en.roles(card.roles) || "role unknown",
        level ? `player has it at level ${level}` : "player does not own it",
        ...results,
      ].join("; ") + ".",
    ];
  });
}

/** Everything the app knows, as text. Every figure is counted or predicted by the app. */
export function allData(app: AppData, deck: Deck | null, title: string): string {
  const { engine, stats, battles } = app;
  const lines = [sourceNote(app)];
  if (deck) {
    lines.push("", "THE DECK BEING DISCUSSED", deckLine(app, title, deck));
    lines.push(...engine.weaknesses(deck).map((w) => `Weak spot: ${TEXT.en.weak(w)}`), ...matchupLines(app, title, deck));
  }
  for (const [mode, name] of MODES) {
    const found = stats?.modes[mode];
    if (!found?.decks.length) continue;
    lines.push("", `POPULAR DECKS IN ${name.toUpperCase()}, from ${whole(found.battles)} battles`);
    lines.push(
      ...found.decks.slice(0, 12).map(
        (d) => `${d.cards.map(engine.cardName).join(", ")}: win rate ${percent(d.wins, d.games)} over ${whole(d.games)} games, used in ${percent(d.games, 2 * found.battles)} of decks.`,
      ),
    );
  }
  if (battles.length) {
    lines.push("", "THE PLAYER'S LAST BATTLES, newest first");
    for (const { team, opponent } of battles.slice(0, RECENT_BATTLES)) {
      const [mine, theirs] = [team[0]!, opponent[0]!];
      const result = mine.crowns > theirs.crowns ? "Won" : mine.crowns < theirs.crowns ? "Lost" : "Draw";
      const names = (cards: typeof mine.cards) => cards.map((c) => engine.cardName(c.id)).join(", ");
      lines.push(`${result} ${mine.crowns}-${theirs.crowns} with ${names(mine.cards)} against ${names(theirs.cards)}.`);
    }
  }
  lines.push("", "ALL CARDS", ...cardLines(app, engine.catalog.keys()));
  return lines.join("\n");
}
