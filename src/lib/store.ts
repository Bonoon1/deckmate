"use client";

import { useSyncExternalStore } from "react";
import { EMPTY_CONTEXT, type Block, type ChatContext } from "../chat/respond.ts";
import type { Deck } from "../engine/index.ts";
import { appFor, type App } from "./app.ts";
import { isErrorCode, readLive, type LiveData, type LiveErrorCode } from "./live.ts";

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
export type SavedIdea = Item & { prompt: string; blocks: Block[] };
export type SavedChat = Item & { chat: Chat };
export interface Saved {
  decks: SavedDeck[];
  ideas: SavedIdea[];
  chats: SavedChat[];
}
export type SavedKind = keyof Saved;

export interface AppState {
  version: 1;
  player: "sample" | "live" | null;
  saved: Saved;
  chat: Chat;
}

const KEY = "deckmate";
/** Kept apart, because it is large and can always be fetched again. */
const LIVE_KEY = "deckmate-live";
export const EMPTY_CHAT: Chat = { messages: [], context: EMPTY_CONTEXT };
const EMPTY: AppState = {
  version: 1,
  player: null,
  saved: { decks: [], ideas: [], chats: [] },
  chat: EMPTY_CHAT,
};

let state: AppState | null = null;
let live: LiveData | null = null;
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
        (b.type === "deck" && typeof b.title === "string" && isDeck(b.deck))),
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

/** Keeps only well-formed items, so a damaged file can never break the app. */
export function readSaved(x: unknown): Saved | null {
  if (!isObject(x) || !Array.isArray(x.decks) || !Array.isArray(x.ideas) || !Array.isArray(x.chats)) return null;
  return {
    decks: x.decks.filter((d) => isItem(d) && isDeck(d.deck) && typeof d.experimental === "boolean"),
    ideas: x.ideas.filter((d) => isItem(d) && typeof d.prompt === "string" && isBlocks(d.blocks)),
    chats: x.chats.filter((d) => isItem(d) && isChat(d.chat)),
  };
}

function load(): AppState {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!isObject(raw) || raw.version !== 1) return EMPTY;
    if (raw.player === "live") live = readLive(JSON.parse(localStorage.getItem(LIVE_KEY) ?? "null"));
    return {
      version: 1,
      player: raw.player === "sample" ? "sample" : live ? "live" : null,
      saved: readSaved(raw.saved) ?? EMPTY.saved,
      chat: isChat(raw.chat) ? raw.chat : EMPTY_CHAT,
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
  listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** null while the page is still loading what is stored on the device. */
export const useAppState = () => useSyncExternalStore<AppState | null>(subscribe, getState, () => null);
/** The player on screen; the sample player until a real one is loaded. */
export function useApp(): App {
  const player = useAppState()?.player;
  return appFor(player === "live" ? live : null);
}
export const getLive = (): LiveData | null => (getState().player === "live" ? live : null);

export function showLive(data: LiveData) {
  live = data;
  update(() => ({ player: "live" }));
  try {
    localStorage.setItem(LIVE_KEY, JSON.stringify(data));
  } catch {
    // The player still shows; after closing the app it has to be looked up again.
    localStorage.removeItem(LIVE_KEY);
  }
}
/** Leaves nothing of a real player behind on this device. */
export function choosePlayer(player: "sample" | null) {
  live = null;
  localStorage.removeItem(LIVE_KEY);
  update(() => ({ player }));
}

export async function post(path: string, body: unknown): Promise<{ data: unknown } | { error: LiveErrorCode }> {
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data: unknown = await response.json().catch(() => null);
    if (response.ok) return { data };
    const code = isObject(data) ? data.error : null;
    return { error: isErrorCode(code) ? code : "unavailable" };
  } catch {
    return { error: "offline" };
  }
}

/** Fetches a player and shows it. Returns what went wrong, or null. */
export async function lookUp(tag: string): Promise<LiveErrorCode | null> {
  const before = live;
  const result = await post("/api/player", { tag });
  if ("error" in result) return result.error;
  const data = readLive(result.data);
  if (!data) return "unexpected";
  // Someone chose another player while this refresh was under way.
  if (live !== before) return null;
  showLive(data);
  return null;
}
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
  return appFor(getLive());
}
export async function unlock(pin: string): Promise<LiveErrorCode | null> {
  const result = await post("/api/unlock", { pin });
  return "error" in result ? result.error : null;
}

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
export const saveIdea = (prompt: string, blocks: Block[]) =>
  update((s) => ({
    saved: { ...s.saved, ideas: [{ ...newItem(prompt), prompt, blocks }, ...s.saved.ideas] },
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
  JSON.stringify({ app: "deckmate", version: 1, exportedAt: new Date().toISOString(), saved: getState().saved }, null, 2);

/** Adds items from an export file; items you already have stay as they are. */
export function importSaved(text: string): { added: number } | { error: string } {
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
  update((s) => ({
    saved: {
      decks: merge(s.saved.decks, saved.decks),
      ideas: merge(s.saved.ideas, saved.ideas),
      chats: merge(s.saved.chats, saved.chats),
    },
  }));
  return { added };
}
