import {
  addDecks,
  brokenRules,
  buildCatalog,
  buildCollection,
  createEngine,
  createSearch,
  createTeams,
  DUO_LEVEL,
  GAME_MODES,
  openSlots,
  withNames,
  type BuiltTeam,
  type CardId,
  type Collection,
  type Deck,
  type Engine,
  type KeptDeck,
  type SlotRule,
  type Team,
  type TeamResult,
  type TeamScore,
} from "../engine/index.ts";
import { currentDeck, type App } from "./app.ts";
import { arenaNumber, readPlayer, type LiveData } from "./live.ts";
import { sampleEngineData, type ApiPlayer } from "./sample.ts";

/** The person someone plays 2v2 with. Kept on the device only, and never part of an export. */
export interface Partner {
  fetchedAt: string;
  player: ApiPlayer;
}
export function readPartner(x: unknown): Partner | null {
  const { fetchedAt, player: raw } = (typeof x === "object" && x !== null ? x : {}) as Record<string, unknown>;
  const player = readPlayer(raw);
  return player && typeof fetchedAt === "string" ? { fetchedAt, player } : null;
}

/** All a search has to know about someone. */
export type TeamPlayer = Pick<ApiPlayer, "cards" | "arena">;

/** In 2v2 every card has the same level, so only what someone owns counts. */
const collectionOf = ({ cards }: TeamPlayer): Collection => new Map([...buildCollection(cards)].map(([id, card]) => [id, { ...card, level: DUO_LEVEL }]));
const slotsOf = ({ arena }: TeamPlayer): SlotRule[] => openSlots(arenaNumber(arena.rawName));

const engines = new WeakMap<LiveData, { engine: Engine; score: TeamScore }>();
/** Scores against teams from real 2v2 battles; null while there are none, or no predictions that mean anything. */
function duoEngine({ source, stats, predictions, engine: { model } }: App) {
  const duo = stats?.duo;
  if (!source || !stats || predictions === "sample" || !duo?.teams.length) return null;
  let made = engines.get(source);
  if (!made) {
    const { cards } = source;
    const { roles } = sampleEngineData;
    const catalog = buildCatalog(cards, roles);
    const engine = createEngine({
      cards,
      roles,
      // As it came, because the engine of the app has made it fit the mode someone plays. In 2v2
      // the weights without those of Ranked did as well as with them.
      model: source.model ?? model,
      metaDecks: withNames(addDecks([duo.decks, ...GAME_MODES.map((mode) => stats.modes[mode].decks)]), catalog),
      field: withNames(duo.teams.flat().map((deck) => ({ cards: [...deck.cards], forms: deck.forms, games: 1, wins: 0 })), catalog),
    });
    engines.set(source, (made = { engine, score: engine.teams(duo.teams) }));
  }
  return made;
}

function teamsOf(app: App, partner: TeamPlayer) {
  const made = duoEngine(app);
  if (!made) return null;
  const { excluded, priorities } = app.settings;
  const search = (player: TeamPlayer) => createSearch(made.engine, { collection: collectionOf(player), slots: slotsOf(player), excluded, priorities });
  return createTeams(made.score, made.engine.catalog, [search(app.player), search(partner)]);
}

/** Two decks that belong together. null when there is nothing to score them against. */
export const findTeams = (app: App, partner: TeamPlayer, kept: KeptDeck | null): TeamResult | null => teamsOf(app, partner)?.find(kept) ?? null;
/** The figures of a team someone saved. They do not depend on who owns the cards. */
export function measureTeam(app: App, [mine, theirs]: Team): BuiltTeam {
  const plain = (deck: Deck) => ({ deck, metrics: app.engine.metrics(deck) });
  return (
    teamsOf(app, app.player)?.team(mine, theirs) ?? {
      decks: [plain(mine), plain(theirs)],
      winRate: null,
      broken: brokenRules(mine.cards, theirs.cards, app.engine.catalog),
    }
  );
}

/** The deck a partner has ready in the game. */
export const partnerDeck = ({ player }: Partner): Deck => currentDeck({ player, slots: slotsOf(player), battles: [] });
/** A deck from a link, in the forms its owner has. */
export const linkedDeck = (app: App, owner: TeamPlayer, cards: readonly CardId[]): Deck =>
  app.engine.arrangeLink(cards, collectionOf(owner), slotsOf(owner)) ?? { cards, forms: {} };
