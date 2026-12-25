import { createRuleChat, type Block, type Idea } from "../chat/respond.ts";
import {
  autoName,
  baselineModel,
  buildCatalog,
  buildCollection,
  capLevels,
  createEngine,
  createSearch,
  decksByHeight,
  ENOUGH_GAMES,
  isAt,
  DECK_SIZE,
  formsFromFlag,
  formsInSlots,
  gameLevel,
  groupOf,
  hasEstimate,
  metaDecksFrom,
  pastBeginner,
  leagueName,
  openSlots,
  SERIES_SLOTS,
  opponentsFor,
  withNames,
  type ApiPlayerCard,
  type Collection,
  type Deck,
  type Engine,
  type Form,
  type GameMode,
  type Opponents,
  type Place,
  type Search,
  type SlotRule,
  type StatsFile,
  type TrainingReport,
} from "../engine/index.ts";
import { readTime, whole } from "./format.ts";
import { arenaNumber, type LiveData } from "./live.ts";
import { DEFAULT_SETTINGS, type Settings } from "./settings.ts";
import { sampleBattles, sampleEngineData, samplePlayer, sampleStats, type ApiBattle, type ApiPlayer } from "./sample.ts";

/** Everything the screens show, for one player. All of them use the same engine. */
export interface App {
  live: boolean;
  /** What this app was made from, so a worker can make the same one. */
  source: LiveData | null;
  settings: Settings;
  /** The mode decks are made for, and where the player stands in it. */
  mode: GameMode;
  place: Place;
  /** The decks every score is worked out against; null while there are only made-up ones. */
  opponents: Opponents | null;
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

const count = (battles: readonly ApiBattle[], type: string) => battles.filter((b) => b.type === type).length;

/** The mode someone plays most, going by the battles the game still has. */
export const usualMode = (battles: readonly ApiBattle[]): GameMode => (count(battles, "pathOfLegend") > count(battles, "PvP") ? "ranked" : "ladder");

export function placeOf(player: ApiPlayer, mode: GameMode): Place {
  if (mode === "ladder") return { mode, league: null, rating: player.trophies };
  const { leagueNumber = 1, trophies = 0 } = player.currentPathOfLegendSeasonResult ?? {};
  return { mode, league: leagueNumber, rating: trophies };
}

/**
 * The average level of the decks someone plays on Trophy Road. The game matches
 * people there by trophies, which their usual levels already helped them to, so
 * only the difference with those counts. Without battles: the deck they have ready.
 */
export function usualLevel({ player, battles }: Pick<App, "player" | "battles">): number | null {
  const decks = battles.flatMap((b) => (b.type === "PvP" && b.team.length === 1 && b.team[0]!.cards.length === DECK_SIZE ? [b.team[0]!.cards] : []));
  const cards = (decks.length ? decks : [player.currentDeck]).flat().map((c) => gameLevel(c.level, c.maxLevel));
  return cards.length ? cards.reduce((a, b) => a + b, 0) / cards.length : null;
}

/** A league that may say nothing: the lowest one is also what the game gives for someone who did not play this season. */
export function leagueDoubt({ player, battles, place }: Pick<App, "player" | "battles" | "place">): string | null {
  if (place.mode !== "ranked" || place.league !== 1 || count(battles, "pathOfLegend")) return null;
  return player.currentPathOfLegendSeasonResult
    ? `You have no recent Ranked battles. Everyone starts a season in ${leagueName(1)}, so your real level may be higher.`
    : `The game gives no Ranked league for you, so this counts you as ${leagueName(1)}, where everyone starts.`;
}

/** Says against which decks everything is scored, and admits it when those are not really the player's own. */
export function opponentsNote({ opponents }: Pick<App, "opponents">): string {
  if (!opponents) return "";
  const { exact, range, games, own, ownGames } = opponents;
  if (exact) return `Every deck is scored against what is played ${opponents.others.length ? "" : "most "}around you: ${range}, from ${whole(games)} played decks.`;
  const little = games < ENOUGH_GAMES ? " That is still too little to be sure what you will meet." : "";
  return ownGames === games
    ? `Every deck is scored against what is played around you: ${range}, from only ${whole(games)} played decks.${little}`
    : `Too little was collected at your own height (${own}: ${whole(ownGames)} played decks). Every deck is scored against the nearest instead: ${range}, from ${whole(games)} played decks.${little}`;
}

/** Says how the player's card levels count in a win rate, or that they do not. */
export function levelsNote({ engine, opponents, mode }: Pick<App, "engine" | "opponents" | "mode">): string {
  const normal = engine.normalLevel?.toFixed(1);
  if (!normal) return "It does not count your card levels.";
  return mode === "ranked"
    ? `It counts your card levels, compared with the average level of ${normal} at ${opponents!.range}.`
    : `It counts your card levels, compared with ${normal}, the average level of the decks you play. That is because on Trophy Road you meet players you can handle with your usual levels.`;
}

/** How the model did in newer battles at the player's own height; null when that was hardly tested. */
export const testedHere = ({ engine, place }: Pick<App, "engine" | "place">) =>
  engine.model.evaluation?.heights?.find((h) => h.mode === place.mode && isAt(h, place)) ?? null;

let kept: { live: LiveData | null; engines: Map<string, ReturnType<typeof makeEngine>> } | null = null;
/** Making the engine is the slow part, so changing a preference or the mode does not repeat it. */
function engineFor(live: LiveData | null, mode: GameMode, equalLevels: boolean) {
  if (kept?.live !== live) kept = null;
  kept ??= { live, engines: new Map() };
  const player = live?.player ?? samplePlayer;
  const usual = usualLevel({ player, battles: live?.battles ?? sampleBattles });
  const key = `${mode}${equalLevels ? ", equal levels" : ""}`;
  const made = kept.engines.get(key) ?? makeEngine(live, placeOf(player, mode), equalLevels ? null : usual, equalLevels);
  kept.engines.set(key, made);
  return made;
}

function makeEngine(live: LiveData | null, place: Place, usual: number | null, equalLevels: boolean) {
  const stats = live ? live.stats : sampleStats;
  const estimate = live && hasEstimate(stats) ? stats : null;
  const cards = live?.cards ?? sampleEngineData.cards;
  const { roles } = sampleEngineData;
  const model = estimate && live?.model;
  const opponents = estimate && opponentsFor(estimate, place);
  const catalog = buildCatalog(cards, roles);
  // In Ranked the league decides who you meet, so there the levels in that league are what counts. As
  // long as those are not known, levels stay out: the player's usual level said nothing in Ranked.
  const normalLevel = equalLevels ? null : place.mode === "ranked" ? (opponents?.level ?? null) : usual;
  const engine = createEngine(
    estimate
      ? {
          cards,
          roles,
          model: model ?? baselineModel(estimate),
          group: groupOf(place.mode, place.league),
          normalLevel,
          metaDecks: metaDecksFrom(estimate, catalog, !pastBeginner(place)),
          heights: decksByHeight(estimate, place),
          ...(opponents ? { field: withNames(opponents.decks, catalog), others: withNames(opponents.others, catalog) } : {}),
        }
      : { ...sampleEngineData, cards },
  );
  const predictions: App["predictions"] = model ? "model" : estimate ? "estimate" : "sample";
  return { engine, stats, estimate, opponents, predictions };
}

function build(live: LiveData | null, settings: Settings, equalLevels = false): App {
  const player = live?.player ?? samplePlayer;
  const battles = live?.battles ?? sampleBattles;
  const mode = settings.mode ?? usualMode(battles);
  const { engine, stats, estimate, opponents, predictions } = engineFor(live, mode, equalLevels);
  const collection = buildCollection(player.cards);
  // Ranked opens every slot, and so does the stand-in; on Trophy Road it depends on the arena.
  const slots = openSlots(live && mode === "ladder" ? arenaNumber(player.arena.rawName) : undefined);
  const search = createSearch(engine, { ...settings, collection, slots });
  const ready = currentDeck({ player, slots, battles });
  const war = () => {
    const { search, opponents } = warApp(app);
    return { search, range: opponents?.range ?? null };
  };
  const app: App = {
    live: !!live,
    source: live,
    settings,
    mode,
    place: placeOf(player, mode),
    opponents,
    predictions,
    training: live?.training ?? null,
    estimateBattles: estimate?.modes.ranked.battles ?? 0,
    fetchedAt: live?.fetchedAt ?? null,
    player,
    battles,
    stats,
    engine,
    collection,
    slots,
    search,
    chat: createRuleChat(engine, search, { ready, collection, slots, settings, war }),
  };
  return app;
}

const otherMode = new WeakMap<App, App>();
/** The same app for either mode, without changing what the player chose. */
export function inMode(app: App, mode: GameMode): App {
  if (app.mode === mode) return app;
  const made = otherMode.get(app) ?? build(app.source, { ...app.settings, mode });
  otherMode.set(app, made);
  return made;
}
/**
 * The same app as it counts for a Clan War. The game picks opponents there by the
 * player's own trophies, so Trophy Road is what comes closest, whatever mode is chosen.
 */
export const warApp = (app: App): App => inMode(app, "ladder");
/**
 * The same app as it counts for Crown Series. That has nothing to do with the mode
 * chosen elsewhere, but opponents there are about as good as the player. No battles of
 * its own are collected, so the decks around the player in the mode they play most come closest.
 * Win rates are at equal levels: the leagues cap levels, so what is normal elsewhere says nothing there.
 */
export function seriesApp(app: App): App {
  const made = seriesApps.get(app) ?? build(app.source, { ...app.settings, mode: usualMode(app.battles) }, true);
  seriesApps.set(app, made);
  // Its own Crown Series is the same again.
  seriesApps.set(made, made);
  return made;
}
const seriesApps = new WeakMap<App, App>();
/** Looks for decks as they count there: a card is only too low when it is behind up to the cap of a league. */
export const seriesSearch = (app: App, cap: number): Search => {
  const { engine, settings } = seriesApp(app);
  return createSearch(engine, { ...settings, collection: capLevels(app.collection, cap), slots: SERIES_SLOTS });
};

let last: { live: LiveData | null; settings: Settings; app: App } | null = null;
/** Building takes a moment, so the same data gives the same app object. */
export function appFor(live: LiveData | null, settings: Settings = DEFAULT_SETTINGS): App {
  if (!last || last.live !== live || last.settings !== settings) last = { live, settings, app: build(live, settings) };
  return last.app;
}

/**
 * The deck someone has ready now. Here the game sends the forms they own, so the
 * slots say which ones are in play. For a card with both forms that is not enough,
 * but the last battle with this same deck does tell.
 */
export function currentDeck({ player, slots, battles }: Pick<App, "player" | "slots" | "battles">): Deck {
  const cards = player.currentDeck.map((c) => ({ id: c.id, forms: formsFromFlag(c.evolutionLevel) }));
  const order = cards.map((c) => c.id).join();
  const played = battles.find((b) => b.team.length === 1 && b.team[0]!.cards.map((c) => c.id).join() === order);
  const forms = formsInSlots(cards, slots);
  for (const [id, form] of Object.entries(played ? playedDeck(played.team[0]!.cards).forms : {})) if (forms[id]) forms[id] = form;
  return { cards: cards.map((c) => c.id), forms };
}

/** The decks upgrades are for: the one in the game, and what the player saved here. */
export function myDecks(app: App, saved: readonly { name: string; deck: Deck }[]): { name: string; deck: Deck }[] {
  const all = [{ name: "Your current deck", deck: currentDeck(app) }, ...saved];
  const key = (deck: Deck) => deck.cards.toSorted((a, b) => a - b).join();
  return all.filter(({ deck }, i) => deck.cards.length === DECK_SIZE && all.findIndex((d) => key(d.deck) === key(deck)) === i);
}

/** What the model says about the decks of an answer now, to compare with after a new model. */
export const basisOf = (app: App, blocks: readonly Block[]): NonNullable<Idea["basis"]> => ({
  model: app.engine.model.version,
  mode: app.mode,
  wins: blocks.flatMap((b) => (b.type === "deck" ? [(b.war ? warApp(app) : app).engine.metrics(b.deck, app.collection).winRate] : [])),
});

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
  const { type, leagueNumber, team, opponent } = battle;
  const until = app.predictions === "model" ? app.engine.model.trainedTo : app.stats?.modes.ranked.to;
  if (app.predictions === "sample" || !until || (type !== "pathOfLegend" && type !== "PvP")) return null;
  const [mine, theirs] = [team[0]!, opponent[0]!];
  if (team.length !== 1 || opponent.length !== 1 || [mine, theirs].some((s) => new Set(s.cards.map((c) => c.id)).size !== DECK_SIZE || s.cards.length !== DECK_SIZE)) return null;
  const levels = ({ cards }: typeof mine) => new Map(cards.map((c) => [c.id, gameLevel(c.level, c.maxLevel)]));
  const chance = app.engine.predictPlayed(playedDeck(mine.cards), playedDeck(theirs.cards), [levels(mine), levels(theirs)], groupOf(type === "PvP" ? "ladder" : "ranked", leagueNumber));
  const drawn = mine.crowns === theirs.crowns || chance === 50;
  return {
    chance,
    right: drawn ? null : chance > 50 === mine.crowns > theirs.crowns,
    fair: readTime(battle.battleTime).getTime() > Date.parse(until),
  };
}
