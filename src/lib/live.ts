import {
  GAME_MODES,
  TRAINING_REASONS,
  type ApiCard,
  type ApiPlayerCard,
  type DuoCheck,
  type DuoStats,
  type Evaluation,
  type Height,
  type ModelFile,
  type ModeStats,
  type StatsFile,
  type TrainingReport,
} from "../engine/index.ts";
import type { ApiBattle, ApiBattleSide, ApiPlayer } from "./sample.ts";

/** Everything the app needs for one real player. Stored on the device only. */
export interface LiveData {
  fetchedAt: string;
  player: ApiPlayer;
  battles: ApiBattle[];
  cards: ApiCard[];
  /** null until enough battles have been collected. From the server also null when it is not new, or cannot be read. */
  stats: StatsFile | null;
  /** The trained model, once one has passed its test. */
  model: ModelFile | null;
  /** What the last training run found. */
  training: TrainingReport | null;
}

/** What a device has already, so the server does not send it again: it is by far the largest part. */
export interface Known {
  stats?: string;
  model?: string;
}

/** Every error has one clear text; raw API messages are never shown. */
export const LIVE_ERRORS = {
  "not-configured": "Live data is not connected on this site yet.",
  locked: "Enter the app PIN to use live data.",
  "wrong-pin": "That PIN is not right.",
  "too-many-tries": "Too many wrong PINs. Try again in 15 minutes.",
  "bad-tag": "That is not a player tag. A tag uses only 0, 2, 8, 9 and the letters P Y L Q G R J C U V.",
  "not-found": "There is no player with this tag. Check it in the game, under your name.",
  refused: "The game's API refused our key. The key may have expired, or it is not allowed for the proxy address.",
  busy: "The game's API is busy. Wait a minute, then try again.",
  maintenance: "The game is down for maintenance. Try again later.",
  timeout: "The game's API took too long to answer. Try again.",
  unavailable: "The game's API cannot be reached right now. Try again later.",
  unexpected: "The game's API sent something this app does not understand.",
  "own-tag": "That is your own tag. Enter the tag of the person you play with.",
  offline: "No connection. Check your internet, then try again.",
} as const;
export type LiveErrorCode = keyof typeof LIVE_ERRORS;
export const isErrorCode = (x: unknown): x is LiveErrorCode => typeof x === "string" && Object.hasOwn(LIVE_ERRORS, x);

type Json = Record<string, unknown>;
const isObject = (x: unknown): x is Json => typeof x === "object" && x !== null && !Array.isArray(x);
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const text = (x: unknown, fallback = ""): string => (typeof x === "string" ? x.slice(0, 200) : fallback);
const number = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);
const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0;

function readPlayerCard(x: unknown): ApiPlayerCard[] {
  if (!isObject(x) || !isId(x.id) || !isId(x.level) || !isId(x.maxLevel)) return [];
  return [
    {
      id: x.id,
      name: text(x.name, `Card ${x.id}`),
      level: x.level,
      maxLevel: x.maxLevel,
      ...(number(x.evolutionLevel) ? { evolutionLevel: number(x.evolutionLevel) } : {}),
    },
  ];
}

/** Keeps only what the app shows. Returns null when this is not a player. */
export function readPlayer(x: unknown): ApiPlayer | null {
  if (!isObject(x) || typeof x.tag !== "string" || typeof x.name !== "string" || !Array.isArray(x.cards)) return null;
  const arena = isObject(x.arena) ? x.arena : {};
  const ranked = x.currentPathOfLegendSeasonResult;
  return {
    tag: text(x.tag),
    name: text(x.name),
    trophies: number(x.trophies),
    bestTrophies: number(x.bestTrophies),
    arena: { name: text(arena.name, "Unknown arena"), rawName: text(arena.rawName) },
    currentPathOfLegendSeasonResult: isObject(ranked) && isId(ranked.leagueNumber) ? { leagueNumber: ranked.leagueNumber, trophies: number(ranked.trophies) } : null,
    cards: x.cards.flatMap(readPlayerCard),
    supportCards: list(x.currentDeckSupportCards ?? x.supportCards).flatMap(readPlayerCard),
    currentDeck: list(x.currentDeck).flatMap(readPlayerCard),
  };
}

function readSide(x: unknown): ApiBattleSide[] {
  if (!isObject(x)) return [];
  return [
    {
      name: text(x.name, "Unknown player"),
      crowns: number(x.crowns),
      ...(typeof x.trophyChange === "number" ? { trophyChange: x.trophyChange } : {}),
      cards: list(x.cards).flatMap(readPlayerCard),
    },
  ];
}

/** Tags of other players are left out; the app has no use for them. */
export function readBattles(x: unknown): ApiBattle[] {
  return list(x).flatMap((b): ApiBattle[] => {
    // Boat battles have no opponent who plays back, so there is no result to compare.
    if (!isObject(b) || typeof b.battleTime !== "string" || b.type === "boatBattle") return [];
    const team = list(b.team).flatMap(readSide);
    const opponent = list(b.opponent).flatMap(readSide);
    if (!team.length || !opponent.length) return [];
    return [{ type: text(b.type), battleTime: text(b.battleTime), ...(isId(b.leagueNumber) ? { leagueNumber: b.leagueNumber } : {}), team, opponent }];
  });
}

export function readCards(x: unknown): ApiCard[] | null {
  const items = isObject(x) ? list(x.items) : [];
  const cards = items.flatMap((c): ApiCard[] => {
    if (!isObject(c) || !isId(c.id) || !isId(c.maxLevel) || typeof c.name !== "string") return [];
    const icons = isObject(c.iconUrls) ? c.iconUrls : {};
    const icon = (key: string) => {
      const url = icons[key];
      return typeof url === "string" && url.startsWith("https://api-assets.clashroyale.com/") ? { [key]: url } : {};
    };
    return [
      {
        id: c.id,
        name: text(c.name),
        rarity: text(c.rarity, "common"),
        maxLevel: c.maxLevel,
        ...(typeof c.elixirCost === "number" ? { elixirCost: c.elixirCost } : {}),
        ...(typeof c.maxEvolutionLevel === "number" ? { maxEvolutionLevel: c.maxEvolutionLevel } : {}),
        iconUrls: { ...icon("medium"), ...icon("evolutionMedium"), ...icon("heroMedium") },
      },
    ];
  });
  return cards.length ? cards : null;
}

const isDecks = (x: unknown) =>
  Array.isArray(x) &&
  x.every(
    (d) =>
      isObject(d) &&
      Array.isArray(d.cards) &&
      d.cards.length === 8 &&
      d.cards.every(isId) &&
      isObject(d.forms) &&
      Object.values(d.forms).every((f) => f === "evolution" || f === "hero") &&
      typeof d.games === "number" &&
      typeof d.wins === "number" &&
      (d.players === undefined || typeof d.players === "number"),
  );
/** Nothing was counted for these decks, so only the cards and forms have to be right. */
const areUncounted = (x: unknown) => Array.isArray(x) && isDecks(x.map((d: unknown) => (isObject(d) ? { ...d, games: 0, wins: 0 } : d)));
const isOthers = (x: unknown) => x === undefined || (isObject(x) && isNumber(x.players) && areUncounted(x.decks));
const isCounted = (x: unknown) => x === undefined || (Array.isArray(x) && x.every((c) => Array.isArray(c) && c.length === 2 && isId(c[0]) && isNumber(c[1])));
const isHeight = (x: unknown): x is Json & Height =>
  isObject(x) && (x.league === null || isId(x.league)) && typeof x.from === "number" && (x.to === null || typeof x.to === "number");
const isMode = (x: unknown): x is ModeStats =>
  isObject(x) &&
  typeof x.battles === "number" &&
  Array.isArray(x.periods) &&
  x.periods.every(
    (p) =>
      isObject(p) &&
      typeof p.days === "number" &&
      typeof p.battles === "number" &&
      Array.isArray(p.cards) &&
      p.cards.every((c) => Array.isArray(c) && c.length === 3 && c.every((n) => typeof n === "number")),
  ) &&
  isDecks(x.decks) &&
  (x.heights === undefined || (Array.isArray(x.heights) && x.heights.every((h) => isHeight(h) && typeof h.games === "number" && (h.level === undefined || isNumber(h.level)) && isDecks(h.decks) && isOthers(h.others) && isCounted(h.cards))));

const isDuo = (x: unknown): x is DuoStats =>
  isObject(x) &&
  [x.battles, x.days, x.recent].every(isNumber) &&
  (x.level === null || isId(x.level)) &&
  Array.isArray(x.teams) &&
  x.teams.every((team) => Array.isArray(team) && team.length === 2 && areUncounted(team)) &&
  isDecks(x.decks);

export function readStats(x: unknown): StatsFile | null {
  if (!isObject(x) || x.formatVersion !== 1 || typeof x.updatedAt !== "string" || typeof x.collectingSince !== "string")
    return null;
  const modes = x.modes;
  if (!isObject(modes) || !GAME_MODES.every((m) => isMode(modes[m]))) return null;
  if (x.duo !== undefined && !isDuo(x.duo)) return null;
  return x as unknown as StatsFile;
}

const isWeights = (x: unknown) => isObject(x) && Object.values(x).every(isNumber);
const isTime = (x: unknown) => typeof x === "string" && !Number.isNaN(Date.parse(x));
const isPart = (x: unknown) => isObject(x) && isNumber(x.games) && (x.accuracy === null || isNumber(x.accuracy));
const perMode = (x: unknown, is: (part: unknown) => boolean) => isObject(x) && GAME_MODES.every((m) => is(x[m]));
const isGroup = (x: unknown) =>
  isObject(x) && isNumber(x.scale) && x.scale >= 0 && (x.matchups === undefined || (isNumber(x.matchups) && x.matchups >= 0)) && [x.cards, x.versus, x.decks].every((w) => w === undefined || isWeights(w)) && isNumber(x.level);
const isLevelCheck = (x: unknown) =>
  isObject(x) &&
  typeof x.reliable === "boolean" &&
  [x.games, x.needed, x.trained, x.tested].every(isNumber) &&
  [x.trainedError, x.testedError].every((e) => e === null || isNumber(e)) &&
  (x.cards === undefined || (isObject(x.cards) && typeof x.cards.used === "boolean" && isNumber(x.cards.returned) && (x.cards.error === null || isNumber(x.cards.error))));
const isEvaluation = (x: unknown): x is Evaluation => {
  if (!isObject(x)) return false;
  const { withLevels } = x;
  return (
    [x.accuracy, x.baselineAccuracy, x.logLoss, x.baselineLogLoss, x.trainGames, x.testGames].every(isNumber) &&
    [x.testFrom, x.testTo].every(isTime) &&
    isPart(x.unseenDecks) &&
    perMode(x.modes, isPart) &&
    (withLevels === undefined || (isObject(withLevels) && isNumber(withLevels.accuracy) && isNumber(withLevels.logLoss) && perMode(withLevels.modes, isPart))) &&
    (x.heights === undefined || (Array.isArray(x.heights) && x.heights.every((h) => isHeight(h) && isPart(h) && GAME_MODES.some((m) => m === (h as Json).mode)))) &&
    (x.levels === undefined || isLevelCheck(x.levels)) &&
    Array.isArray(x.calibration) &&
    x.calibration.every((c) => isObject(c) && [c.predicted, c.actual, c.games].every(isNumber))
  );
};

/** Only a real model that was tested; anything else would give figures without a basis. */
export function readModel(x: unknown): ModelFile | null {
  if (!isObject(x) || x.formatVersion !== 1 || x.sample !== false || !isTime(x.trainedAt) || !isTime(x.trainedTo)) return null;
  const { members, support } = x;
  const complete =
    Array.isArray(members) &&
    members.length > 0 &&
    members.every(
      (m) =>
        isObject(m) &&
        isNumber(m.share) &&
        isWeights(m.cards) &&
        [m.forms, m.pairs, m.matchups].every((w) => w === undefined || isWeights(w)) &&
        (m.ranked === undefined ||
          (isObject(m.ranked) && isWeights(m.ranked.cards) && (m.ranked.forms === undefined || isWeights(m.ranked.forms)) && (m.ranked.unusual === undefined || isNumber(m.ranked.unusual)))),
    ) &&
    (x.modes === undefined || (perMode(x.modes, isGroup) && ((x.modes as Json).top === undefined || isGroup((x.modes as Json).top)))) &&
    [x.cardLevels, x.special].every((w) => w === undefined || isWeights(w)) &&
    // A level can only help, so anything else is a damaged file.
    (x.levelWeight === null || (isNumber(x.levelWeight) && x.levelWeight > 0)) &&
    [x.pairGames, ...members.map((m) => (m as Json).unusual)].every((n) => n === undefined || isNumber(n)) &&
    isObject(support) &&
    isWeights(support.cards) &&
    isWeights(support.pairs) &&
    (x.duo === undefined || (isObject(x.duo) && isWeights(x.duo.cards))) &&
    isEvaluation(x.evaluation);
  return complete ? (x as unknown as ModelFile) : null;
}

const isDuoCheck = (x: unknown): x is DuoCheck =>
  isObject(x) &&
  [x.battles, x.accuracy, x.needed].every(isNumber) &&
  isObject(x.correction) &&
  typeof x.correction.used === "boolean" &&
  isNumber(x.correction.games) &&
  [x.correction.gain, x.correction.error].every((n) => n === null || isNumber(n)) &&
  Array.isArray(x.rules) &&
  x.rules.every((r) => isObject(r) && typeof r.rule === "string" && isNumber(r.effect) && (r.error === null || isNumber(r.error)) && typeof r.confirmed === "boolean");

export function readTraining(x: unknown): TrainingReport | null {
  const complete =
    isObject(x) &&
    x.formatVersion === 1 &&
    isTime(x.checkedAt) &&
    isNumber(x.battles) &&
    isNumber(x.needed) &&
    typeof x.live === "boolean" &&
    (x.reason === null || TRAINING_REASONS.some((r) => r === x.reason)) &&
    (x.evaluation === null || isEvaluation(x.evaluation)) &&
    (x.duo === undefined || x.duo === null || isDuoCheck(x.duo));
  return complete ? (x as unknown as TrainingReport) : null;
}

export function readLive(x: unknown): LiveData | null {
  if (!isObject(x) || typeof x.fetchedAt !== "string") return null;
  const player = readPlayer(x.player);
  const cards = readCards({ items: x.cards });
  if (!player || !cards) return null;
  return {
    fetchedAt: x.fetchedAt,
    player,
    battles: readBattles(x.battles),
    cards,
    stats: readStats(x.stats),
    model: readModel(x.model),
    training: readTraining(x.training),
  };
}

/**
 * Arena number for the special slots. Only names such as "Arena7" carry it; the
 * later arenas use other names and have every slot open.
 */
export function arenaNumber(rawName: string | undefined): number | undefined {
  if (rawName === "TrainingCamp") return 0;
  const match = /^Arena(\d+)$/.exec(rawName ?? "");
  return match ? Number(match[1]) : undefined;
}
