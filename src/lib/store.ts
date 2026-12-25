"use client";

import { useSyncExternalStore } from "react";
import { EMPTY_CONTEXT, type Block, type ChatContext, type Idea } from "../chat/respond.ts";
import { GAME_MODES, isWholeTeam, SERIES_DECKS, SERIES_LEAGUES, type Deck, type SeriesDecks, type Team } from "../engine/index.ts";
import { appFor, type App } from "./app.ts";
import { readPartner, type Partner } from "./duo.ts";
import { forgetStored, readKept, readStored, writeKept, writeStored } from "./device.ts";
import { readPlayed, remember, type Played } from "./results.ts";
import { DEFAULT_SETTINGS, isDefault, readSettings, type Settings } from "./settings.ts";
import { isErrorCode, readLive, type Known, type LiveData, type LiveErrorCode } from "./live.ts";

export type Message = { from: "me"; text: string } | { from: "app"; blocks: Block[] };
export interface Chat {
  messages: Message[];
  context: ChatContext;
}

interface Item {
  id: string;
  name: string;
  savedAt: string;
}
export type SavedDeck = Item & { deck: Deck; experimental: boolean };
/** The player's deck first, then that of the partner. Says nothing about who that was. */
export type SavedTeam = Item & { decks: Team };
export type SavedIdea = Item & Idea;
export type SavedChat = Item & { chat: Chat };
export interface Saved {
  decks: SavedDeck[];
  teams: SavedTeam[];
  ideas: SavedIdea[];
  chats: SavedChat[];
}
export type SavedKind = keyof Saved;

export const TOOL_TABS = ["deck", "matchups", "preferences"] as const;
export type ToolTab = (typeof TOOL_TABS)[number];
/** What is on the Tools screen, so it is still there after a look at another screen. */
export interface Tools {
  tab: ToolTab;
  /** May have fewer than 8 cards. */
  deck: Deck;
  rivals: Deck[];
}

export const DECK_TABS = ["you", "war", "series", "duo", "upgrades"] as const;
export type DeckTab = (typeof DECK_TABS)[number];

/** What the player filled in for Crown Series. The game does not tell the app which league someone is in. */
export interface Series {
  league: number | null;
  decks: SeriesDecks;
}

export interface AppState {
  version: 1;
  player: "live" | null;
  /** Who the player plays 2v2 with. */
  partner: Partner | null;
  saved: Saved;
  chat: Chat;
  settings: Settings;
  tools: Tools;
  /** What the Decks screen shows. */
  decks: DeckTab;
  series: Series;
}

const KEY = "deckmate";
export const EMPTY_CHAT: Chat = { messages: [], context: EMPTY_CONTEXT };
export const NO_CARDS: Deck = { cards: [], forms: {} };
const EMPTY_TOOLS: Tools = { tab: "deck", deck: NO_CARDS, rivals: [] };
export const MAX_RIVALS = 6;
const EMPTY: AppState = {
  settings: DEFAULT_SETTINGS,
  tools: EMPTY_TOOLS,
  decks: "you",
  series: { league: null, decks: SERIES_DECKS[0] },
  version: 1,
  player: null,
  partner: null,
  saved: { decks: [], teams: [], ideas: [], chats: [] },
  chat: EMPTY_CHAT,
};

let state: AppState | null = null;
let live: LiveData | null = null;
/** The battles of the player on screen that this device has seen, also those the game does not show any more. */
interface Kept {
  tag: string;
  battles: readonly Played[];
}
let kept: Kept | null = null;
const NO_BATTLES: readonly Played[] = [];
/** Reading the player takes a moment; until then the screens show nothing. */
let ready = false;
let reading = false;
let saveFailed = false;
const listeners = new Set<() => void>();

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const isIds = (x: unknown): x is number[] => Array.isArray(x) && x.every((n) => Number.isInteger(n));
const isDeck = (x: unknown): x is Deck =>
  isObject(x) &&
  isIds(x.cards) &&
  x.cards.length <= 8 &&
  isObject(x.forms) &&
  Object.values(x.forms).every((f) => f === "evolution" || f === "hero");
const isBlocks = (x: unknown): x is Block[] =>
  Array.isArray(x) &&
  x.every(
    (b) =>
      isObject(b) &&
      ((b.type === "text" && typeof b.text === "string") ||
        (b.type === "deck" && typeof b.title === "string" && isDeck(b.deck) && [b.folded, b.war].every((x) => x === undefined || typeof x === "boolean"))),
  );
const isChat = (x: unknown): x is Chat =>
  isObject(x) &&
  Array.isArray(x.messages) &&
  x.messages.every(
    (m) => isObject(m) && ((m.from === "me" && typeof m.text === "string") || (m.from === "app" && isBlocks(m.blocks))),
  ) &&
  isObject(x.context) &&
  (x.context.lang === "en" || x.context.lang === "nl") &&
  (x.context.deck === null || isDeck(x.context.deck)) &&
  isIds(x.context.locked) &&
  isIds(x.context.excluded);
const isItem = (x: unknown): x is Record<string, unknown> & Item =>
  isObject(x) && typeof x.id === "string" && typeof x.name === "string" && typeof x.savedAt === "string";

const isBasis = (x: unknown): x is NonNullable<Idea["basis"]> =>
  isObject(x) && typeof x.model === "string" && GAME_MODES.some((m) => m === x.mode) && Array.isArray(x.wins) && x.wins.every((n) => Number.isFinite(n));

/** Keeps only well-formed items, so a damaged file can never break the app. */
export function readSaved(x: unknown): Saved | null {
  if (!isObject(x) || !Array.isArray(x.decks) || !Array.isArray(x.ideas) || !Array.isArray(x.chats)) return null;
  return {
    decks: x.decks.filter((d) => isItem(d) && isDeck(d.deck) && typeof d.experimental === "boolean"),
    // Missing in what was saved or exported before there was 2v2.
    teams: Array.isArray(x.teams) ? x.teams.filter((d) => isItem(d) && Array.isArray(d.decks) && d.decks.every(isDeck) && isWholeTeam(d.decks)) : [],
    ideas: x.ideas.filter((d) => isItem(d) && typeof d.prompt === "string" && isBlocks(d.blocks)).map(({ basis, ...d }) => (isBasis(basis) ? { ...d, basis } : d)),
    chats: x.chats.filter((d) => isItem(d) && isChat(d.chat)),
  };
}

function readTools(x: unknown): Tools {
  if (!isObject(x)) return EMPTY_TOOLS;
  return {
    tab: TOOL_TABS.find((t) => t === x.tab) ?? "deck",
    deck: isDeck(x.deck) ? x.deck : NO_CARDS,
    rivals: Array.isArray(x.rivals) ? x.rivals.filter(isDeck).slice(0, MAX_RIVALS) : [],
  };
}

const readSeries = (x: unknown): Series =>
  isObject(x)
    ? { league: SERIES_LEAGUES.find((l) => l.league === x.league)?.league ?? null, decks: SERIES_DECKS.find((n) => n === x.decks) ?? EMPTY.series.decks }
    : EMPTY.series;

function load(): AppState {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!isObject(raw) || raw.version !== 1) return EMPTY;
    return {
      version: 1,
      player: raw.player === "live" ? "live" : null,
      partner: readPartner(raw.partner),
      saved: readSaved(raw.saved) ?? EMPTY.saved,
      chat: isChat(raw.chat) ? raw.chat : EMPTY_CHAT,
      settings: readSettings(raw.settings),
      tools: readTools(raw.tools),
      decks: DECK_TABS.find((t) => t === raw.decks) ?? "you",
      series: readSeries(raw.series),
    };
  } catch {
    return EMPTY;
  }
}

export const getState = (): AppState => (state ??= load());

export function update(change: (s: AppState) => Partial<AppState>) {
  state = { ...getState(), ...change(getState()) };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    saveFailed = false;
  } catch {
    saveFailed = true;
  }
  tell();
}
const tell = () => listeners.forEach((l) => l());

/** What the screens show: null until the player is read as well. */
function shown(): AppState | null {
  if (ready) return getState();
  if (getState().player !== "live") ready = true;
  else if (!reading) {
    reading = true;
    void readStored().then(async (stored) => {
      const found = readLive(stored);
      const own = found && (await keepBattles(found));
      // Someone can have looked up a player by now.
      if (!live) [live, kept] = [found, own];
      if (!live) state = { ...getState(), player: null };
      ready = true;
      tell();
    });
  }
  return ready ? getState() : null;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** null while the page is still loading what is stored on the device. */
export const useAppState = () => useSyncExternalStore<AppState | null>(subscribe, shown, () => null);
/**
 * The player on screen. Only for parts that show once there is one: without a player
 * this works out a made-up stand-in, which takes time and must never be seen.
 */
export function useApp(): App {
  const state = useAppState();
  return appFor(state?.player === "live" ? live : null, state?.settings);
}
/** The normal battles of the player on screen, newest first. */
export const usePlayed = (): readonly Played[] =>
  useSyncExternalStore(subscribe, () => (kept && kept.tag === getLive()?.player.tag ? kept.battles : NO_BATTLES), () => NO_BATTLES);

/** Adds the battles the game shows now to those this device has kept. */
async function keepBattles({ player: { tag }, battles }: LiveData): Promise<Kept> {
  const before = kept?.tag === tag ? kept.battles : readPlayed(await readKept(tag));
  const all = remember(before, battles);
  if (all[0]?.time !== before[0]?.time) await writeKept(tag, all);
  return { tag, battles: all };
}

export const getLive = (): LiveData | null => (getState().player === "live" ? live : null);

export function showLive(data: LiveData) {
  live = data;
  ready = true;
  update(() => ({ player: "live" }));
  void writeStored(data).then((stored) => {
    if (stored) return;
    // The player still shows; after closing the app it has to be looked up again.
    saveFailed = true;
    tell();
  });
}

/** Removes the player, the partner and all collected data, for when those make a screen fail. Saved items stay. */
export async function forgetPlayer() {
  await forgetStored();
  live = kept = null;
  update(() => ({ player: null, partner: null }));
}

/** Longer than the server itself may take, so this only ends a connection that is lost. */
const PATIENCE_MS = { "/api/chat": 130_000, other: 40_000 };

export async function post(path: string, body: unknown): Promise<{ data: unknown } | { error: LiveErrorCode }> {
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(path === "/api/chat" ? PATIENCE_MS[path] : PATIENCE_MS.other),
    });
    const data: unknown = await response.json().catch(() => null);
    if (response.ok) return { data };
    const code = isObject(data) ? data.error : null;
    return { error: isErrorCode(code) ? code : "unavailable" };
  } catch (e) {
    return { error: e instanceof DOMException && e.name === "TimeoutError" ? "timeout" : "offline" };
  }
}

/** One server can still hold the previous stats while another gave out the new ones already. */
const isOlder = (stats: LiveData["stats"], before: LiveData["stats"] | undefined) =>
  !!stats && !!before && Date.parse(stats.updatedAt) < Date.parse(before.updatedAt);
/**
 * The server leaves out what this device has already, and what it could not read just
 * now. Either way the collected data that is here stays in use.
 */
export const withKept = (data: LiveData, before: LiveData | null): LiveData => ({
  ...data,
  stats: (isOlder(data.stats, before?.stats) ? null : data.stats) ?? before?.stats ?? null,
  model: data.model ?? before?.model ?? null,
  training: data.training ?? before?.training ?? null,
});

/** Fetches a player and shows it. Returns what went wrong, or null. */
export async function lookUp(tag: string): Promise<LiveErrorCode | null> {
  const before = live;
  const known: Known = { stats: before?.stats?.updatedAt, model: before?.model?.version };
  const result = await post("/api/player", { tag, known });
  if ("error" in result) return result.error;
  const data = readLive(result.data);
  if (!data) return "unexpected";
  const own = await keepBattles(data);
  // Someone chose another player while this refresh was under way.
  if (live !== before) return null;
  kept = own;
  showLive(withKept(data, before));
  return null;
}
/**
 * Fetches the person someone plays 2v2 with. The newest collected battles come along,
 * and those are what a team is scored against; the player here stays as it is.
 */
export async function lookUpPartner(tag: string): Promise<LiveErrorCode | null> {
  const mine = getLive();
  if (tag === mine?.player.tag) return "own-tag";
  const known: Known = { stats: mine?.stats?.updatedAt, model: mine?.model?.version };
  const result = await post("/api/player", { tag, known });
  if ("error" in result) return result.error;
  const data = readLive(result.data);
  if (!data) return "unexpected";
  const { fetchedAt, player } = data;
  update(() => ({ partner: { fetchedAt, player } }));
  // By now this can be another player than when the request began.
  const shown = getLive();
  if (shown) showLive(withKept({ ...data, fetchedAt: shown.fetchedAt, player: shown.player, battles: shown.battles }, shown));
  return null;
}
export const forgetPartner = () => update(() => ({ partner: null }));

/** After this long, a screen that needs recent battles fetches the player again. */
const STALE_MS = 15 * 60_000;
export const isStale = (fetchedAt: string) => !(Date.now() - Date.parse(fetchedAt) < STALE_MS);
/** The app with recent battles. When fetching fails, what is already here still works. */
export async function freshApp(onFetch: () => void = () => {}): Promise<App> {
  const shown = getLive();
  if (shown && isStale(shown.fetchedAt)) {
    onFetch();
    await lookUp(shown.player.tag);
  }
  return appFor(getLive(), getState().settings);
}
export async function unlock(pin: string): Promise<LiveErrorCode | null> {
  const result = await post("/api/unlock", { pin });
  return "error" in result ? result.error : null;
}

export const changeSettings = (change: Partial<Settings>) => update((s) => ({ settings: { ...s.settings, ...change } }));
export const changeTools = (change: Partial<Tools>) => update((s) => ({ tools: { ...s.tools, ...change } }));

export const useSaveFailed = () => useSyncExternalStore(subscribe, () => saveFailed, () => false);

const newItem = (name: string): Item => ({
  id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
  name,
  savedAt: new Date().toISOString(),
});

export const sameDeck = (a: Deck, b: Deck) =>
  a.cards.length === b.cards.length && a.cards.every((id) => b.cards.includes(id));

export const saveDeck = (name: string, deck: Deck, experimental: boolean) =>
  update((s) => ({
    saved: { ...s.saved, decks: [{ ...newItem(name), deck, experimental }, ...s.saved.decks] },
  }));
export const saveTeam = (name: string, decks: Team) =>
  update((s) => ({ saved: { ...s.saved, teams: [{ ...newItem(name), decks }, ...s.saved.teams] } }));
export const saveIdea = ({ prompt, ...rest }: Idea) =>
  update((s) => ({
    saved: { ...s.saved, ideas: [{ ...newItem(prompt), prompt, ...rest }, ...s.saved.ideas] },
  }));
export const saveChat = (name: string, chat: Chat) =>
  update((s) => ({ saved: { ...s.saved, chats: [{ ...newItem(name), chat }, ...s.saved.chats] } }));

export const renameItem = (kind: SavedKind, id: string, name: string) =>
  update((s) => ({
    saved: { ...s.saved, [kind]: s.saved[kind].map((x) => (x.id === id ? { ...x, name } : x)) },
  }));
export const deleteItem = (kind: SavedKind, id: string) =>
  update((s) => ({ saved: { ...s.saved, [kind]: s.saved[kind].filter((x) => x.id !== id) } }));

export const exportSaved = () =>
  JSON.stringify({ app: "deckmate", version: 1, exportedAt: new Date().toISOString(), saved: getState().saved, settings: getState().settings }, null, 2);

/**
 * Adds items from an export file; items you already have stay as they are.
 * Preferences come along only when none were set on this device.
 */
export function importSaved(text: string): { added: number; settings: boolean } | { error: string } {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return { error: "This file is not valid JSON. Choose a file you exported from Deckmate." };
  }
  const saved = isObject(file) && file.app === "deckmate" && file.version === 1 ? readSaved(file.saved) : null;
  if (!saved) return { error: "This is not a Deckmate export file." };
  let added = 0;
  const merge = <T extends Item>(mine: T[], theirs: T[]) => {
    const fresh = theirs.filter((x) => !mine.some((y) => y.id === x.id));
    added += fresh.length;
    return [...mine, ...fresh];
  };
  const theirs = readSettings((file as Record<string, unknown>).settings);
  const settings = isDefault(getState().settings) && !isDefault(theirs);
  update((s) => ({
    ...(settings ? { settings: theirs } : {}),
    saved: {
      decks: merge(s.saved.decks, saved.decks),
      teams: merge(s.saved.teams, saved.teams),
      ideas: merge(s.saved.ideas, saved.ideas),
      chats: merge(s.saved.chats, saved.chats),
    },
  }));
  return { added, settings };
}
