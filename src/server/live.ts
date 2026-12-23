import { readBattles, readCards, readModel, readPlayer, readStats, readTraining, type Known, type LiveData, type LiveErrorCode } from "../lib/live.ts";
import { createClashClient, LiveError, type ClashClient } from "./clash.ts";
import { geminiKey, geminiWorks } from "./gemini.ts";
import { configuredPin } from "./pin.ts";

const STATS_URL = "https://github.com/Bonoon1/deckmate/releases/download/data/stats.json";
const STATS_MS = 30 * 60_000;
const RETRY_MS = 60_000;

let client: { key: string; value: ClashClient } | null = null;
function clash(): ClashClient {
  const key = process.env.CR_API_KEY?.trim();
  if (!key) throw new LiveError("not-configured");
  // CR_API_BASE exists for the tests, which use a local stand-in for the API.
  if (client?.key !== key) client = { key, value: createClashClient({ key, base: process.env.CR_API_BASE || undefined }) };
  return client.value;
}

/** One file from the release. The last good one stays in use when a new one cannot be read. */
function collected<T>(name: string, read: (x: unknown) => T | null): () => Promise<T | null> {
  let kept: { until: number; value: T | null } = { until: 0, value: null };
  return async () => {
    if (kept.until > Date.now()) return kept.value;
    let fresh: T | null = null;
    try {
      const url = new URL(name, process.env.STATS_URL || STATS_URL);
      const response = await fetch(url, { signal: AbortSignal.timeout(5000), cache: "no-store" });
      if (response.ok) fresh = read(await response.json());
    } catch {
      // Collected data is optional: the player still loads without it.
    }
    kept = { until: Date.now() + (fresh ? STATS_MS : RETRY_MS), value: fresh ?? kept.value };
    return kept.value;
  };
}
export const loadStats = collected("stats.json", readStats);
const loadModel = collected("model.json", readModel);
const loadTraining = collected("training.json", readTraining);

export async function loadPlayer(tag: string, known: Known = {}): Promise<LiveData> {
  const api = clash();
  const [rawPlayer, rawBattles, rawCards, stats, model, training] = await Promise.all([
    api.player(tag),
    api.battles(tag),
    api.cards(),
    loadStats(),
    loadModel(),
    loadTraining(),
  ]);
  const player = readPlayer(rawPlayer);
  const cards = readCards(rawCards);
  if (!player || !cards) throw new LiveError("unexpected");
  return {
    fetchedAt: new Date().toISOString(),
    player,
    battles: readBattles(rawBattles),
    cards,
    stats: known.stats && stats?.updatedAt === known.stats ? null : stats,
    model: known.model && model?.version === known.model ? null : model,
    training,
  };
}

export interface Service {
  configured: boolean;
  works: boolean;
}
let checked: { until: number; value: Record<string, Service> } | null = null;
/** Yes or no only: never why, because the page is public. */
export async function health(): Promise<Record<string, Service>> {
  if (checked && checked.until > Date.now()) return checked.value;
  const configured = !!process.env.CR_API_KEY?.trim();
  const ai = !!geminiKey();
  const [api, stats, gemini] = await Promise.all([
    configured ? clash().cards().then((c) => !!readCards(c), () => false) : false,
    loadStats(),
    ai && geminiWorks(),
  ]);
  const pin = !!configuredPin();
  const value = {
    gameApi: { configured, works: api },
    collectedBattles: { configured: true, works: !!stats },
    pin: { configured: pin, works: pin },
    gemini: { configured: ai, works: gemini },
  };
  checked = { until: Date.now() + RETRY_MS, value };
  return value;
}

const STATUS: Partial<Record<LiveErrorCode, number>> = {
  "not-configured": 503, locked: 401, "wrong-pin": 401, "too-many-tries": 429, "bad-tag": 400, "not-found": 404,
  busy: 503, maintenance: 503, timeout: 504,
};
const PRIVATE = { "Cache-Control": "private, no-store" };
export const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: PRIVATE });
export const fail = (code: LiveErrorCode) => reply({ error: code }, STATUS[code] ?? 502);
export const failFrom = (e: unknown) => fail(e instanceof LiveError ? e.code : "unavailable");
export const isReady = () => !!process.env.CR_API_KEY?.trim() && !!configuredPin();
