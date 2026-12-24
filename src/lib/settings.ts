import {
  GAME_MODES,
  PRIORITIES,
  PRIORITY_KEYS,
  type CardId,
  type GameMode,
  type Priorities,
} from "../engine/index.ts";

/** What the player chose. Stored on the device, and used by every screen, tool and the chat. */
export interface Settings {
  /** The mode decks are made for; null follows what the player plays most. */
  mode: GameMode | null;
  excluded: CardId[];
  priorities: Priorities;
  /** Only decks that many people play, and none the app would put together itself. */
  popular: boolean;
}
export const DEFAULT_SETTINGS: Settings = { mode: null, excluded: [], priorities: {}, popular: false };

export const isDefault = (s: Settings) => s.mode === null && !s.popular && !s.excluded.length && !Object.values(s.priorities).some((p) => p !== "none");

/** Keeps what is usable, so a damaged file can never break the app. */
export function readSettings(x: unknown): Settings {
  if (typeof x !== "object" || x === null) return DEFAULT_SETTINGS;
  const { mode, excluded, priorities, popular } = x as Record<string, unknown>;
  const chosen = (typeof priorities === "object" && priorities !== null ? priorities : {}) as Record<string, unknown>;
  return {
    mode: GAME_MODES.find((m) => m === mode) ?? null,
    excluded: Array.isArray(excluded) ? [...new Set(excluded.filter((id): id is number => Number.isSafeInteger(id)))] : [],
    priorities: Object.fromEntries(
      PRIORITY_KEYS.flatMap((key) => {
        const value = PRIORITIES.find((p) => p === chosen[key]);
        return value && value !== "none" ? [[key, value]] : [];
      }),
    ),
    popular: popular === true,
  };
}
