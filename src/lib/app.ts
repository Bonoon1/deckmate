import { createRuleChat } from "../chat/respond.ts";
import {
  autoName,
  baselineModel,
  buildCollection,
  createEngine,
  createSearch,
  DECK_SIZE,
  formsFromFlag,
  formsInSlots,
  hasEstimate,
  metaDecksFrom,
  openSlots,
  type ApiPlayerCard,
  type Collection,
  type Deck,
  type Engine,
  type Form,
  type Search,
  type SlotRule,
  type StatsFile,
  type TrainingReport,
} from "../engine/index.ts";
import { readTime } from "./format.ts";
import { arenaNumber, type LiveData } from "./live.ts";
import { sampleBattles, sampleEngineData, samplePlayer, sampleStats, type ApiBattle, type ApiPlayer } from "./sample.ts";

/** Everything the screens show, for one player. All of them use the same engine. */
export interface App {
  live: boolean;
  /** Where predictions come from: made up, worked out from card win rates, or a trained and tested model. */
  predictions: "sample" | "estimate" | "model";
  training: TrainingReport | null;
  /** Battles behind the estimate. */
  estimateBattles: number;
  fetchedAt: string | null;
  player: ApiPlayer;
  battles: ApiBattle[];
  /** null when nothing has been collected yet. */
  stats: StatsFile | null;
  engine: Engine;
  collection: Collection;
  slots: readonly SlotRule[];
  search: Search;
  chat: ReturnType<typeof createRuleChat>;
}

function build(live: LiveData | null): App {
  const player = live?.player ?? samplePlayer;
  const stats = live ? live.stats : sampleStats;
  const estimate = live && hasEstimate(stats) ? stats : null;
  const cards = live?.cards ?? sampleEngineData.cards;
  let engine = createEngine({ ...sampleEngineData, cards });
  const model = estimate && live?.model;
  if (estimate)
    engine = createEngine({
      cards,
      roles: sampleEngineData.roles,
      model: model ?? baselineModel(estimate),
      metaDecks: metaDecksFrom(estimate, engine.catalog),
    });
  const collection = buildCollection(player.cards);
  // The stand-in shows every slot; a real one depends on the arena.
  const slots = openSlots(live ? arenaNumber(player.arena.rawName) : undefined);
  const search = createSearch(engine, { collection, slots });
  return {
    live: !!live,
    predictions: model ? "model" : estimate ? "estimate" : "sample",
    training: live?.training ?? null,
    estimateBattles: estimate?.modes.ranked.battles ?? 0,
    fetchedAt: live?.fetchedAt ?? null,
    player,
    battles: live?.battles ?? sampleBattles,
    stats,
    engine,
    collection,
    slots,
    search,
    chat: createRuleChat(engine, search),
  };
}

let last: { live: LiveData | null; app: App } | null = null;
/** Building takes a moment, so the same data gives the same app object. */
export function appFor(live: LiveData | null): App {
  if (last?.live !== live || !last) last = { live, app: build(live) };
  return last.app;
}

/** The deck someone has ready now. Here the game sends the forms they own, not the ones they play. */
export function currentDeck({ player, slots }: Pick<App, "player" | "slots">): Deck {
  const cards = player.currentDeck.map((c) => ({ id: c.id, forms: formsFromFlag(c.evolutionLevel) }));
  return { cards: cards.map((c) => c.id), forms: formsInSlots(cards, slots) };
}

/** A deck from a battle, exactly as it was played. Here the game sends the form in play. */
export function playedDeck(cards: readonly ApiPlayerCard[]): Deck {
  const forms: Record<string, Form> = {};
  for (const c of cards) {
    const [form] = formsFromFlag(c.evolutionLevel);
    if (form) forms[c.id] = form;
  }
  return { cards: cards.map((c) => c.id), forms };
}

export const deckName = (engine: Engine, deck: Deck): string =>
  deck.cards.length ? autoName(deck.cards, engine.catalog) : "Empty deck";

export interface Foresight {
  /** Predicted chance (0-100) that the player wins. */
  chance: number;
  /** Whether the favourite won; null for a draw. */
  right: boolean | null;
  /** False when this battle may have been used to make the prediction, so it proves nothing. */
  fair: boolean;
}
/** What would have been predicted for a battle, or null for battles the model does not cover. */
export function foresee(app: Pick<App, "engine" | "predictions" | "stats">, battle: ApiBattle): Foresight | null {
  const { type, team, opponent } = battle;
  const until = app.predictions === "model" ? app.engine.model.trainedTo : app.stats?.modes.ranked.to;
  if (app.predictions === "sample" || !until || (type !== "pathOfLegend" && type !== "PvP")) return null;
  const [mine, theirs] = [team[0]!, opponent[0]!];
  if (team.length !== 1 || opponent.length !== 1 || [mine, theirs].some((s) => new Set(s.cards.map((c) => c.id)).size !== DECK_SIZE || s.cards.length !== DECK_SIZE)) return null;
  const chance = app.engine.predict(playedDeck(mine.cards), playedDeck(theirs.cards));
  const drawn = mine.crowns === theirs.crowns || chance === 50;
  return {
    chance,
    right: drawn ? null : chance > 50 === mine.crowns > theirs.crowns,
    fair: readTime(battle.battleTime).getTime() > Date.parse(until),
  };
}
