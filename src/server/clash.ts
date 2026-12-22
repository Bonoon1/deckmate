import type { LiveErrorCode } from "../lib/live.ts";

export const DEFAULT_BASE = "https://proxy.royaleapi.dev/v1";
const TIMEOUT_MS = 8000;
const MAX_CACHED = 100;

export class LiveError extends Error {
  readonly code: LiveErrorCode;
  constructor(code: LiveErrorCode) {
    super(code);
    this.code = code;
  }
}

function errorFor(status: number): LiveErrorCode {
  if (status === 400 || status === 404) return "not-found";
  if (status === 401 || status === 403) return "refused";
  if (status === 429) return "busy";
  if (status === 503) return "maintenance";
  return "unavailable";
}

export interface ClientOptions {
  key: string;
  base?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  wait?: (ms: number) => Promise<unknown>;
  now?: () => number;
}

/** Small read-only client. Errors hold a code only, never the key or the tag. */
export function createClashClient(options: ClientOptions) {
  const { key, base = DEFAULT_BASE, timeoutMs = TIMEOUT_MS } = options;
  const request = options.fetch ?? fetch;
  const wait = options.wait ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  const now = options.now ?? Date.now;
  const cache = new Map<string, { until: number; value: unknown }>();

  async function once(path: string): Promise<Response> {
    try {
      return await request(base + path, {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
    } catch (e) {
      throw new LiveError(e instanceof Error && e.name === "TimeoutError" ? "timeout" : "unavailable");
    }
  }

  async function get(path: string, seconds: number): Promise<unknown> {
    const hit = cache.get(path);
    if (hit && hit.until > now()) return hit.value;
    let response = await once(path);
    for (const pause of [1000, 2500]) {
      if (response.status !== 429) break;
      await wait(pause);
      response = await once(path);
    }
    if (!response.ok) throw new LiveError(errorFor(response.status));
    let value: unknown;
    try {
      value = await response.json();
    } catch (e) {
      throw new LiveError(e instanceof Error && e.name === "TimeoutError" ? "timeout" : "unexpected");
    }
    if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
    cache.set(path, { until: now() + seconds * 1000, value });
    return value;
  }

  const player = (tag: string) => `/players/${encodeURIComponent(tag)}`;
  return {
    player: (tag: string) => get(player(tag), 60),
    battles: (tag: string) => get(`${player(tag)}/battlelog`, 60),
    cards: () => get("/cards", 6 * 3600),
  };
}
export type ClashClient = ReturnType<typeof createClashClient>;
