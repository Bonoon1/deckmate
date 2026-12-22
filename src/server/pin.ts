import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const COOKIE = "deckmate-unlock";
/** The address is public, so a short PIN could simply be guessed. */
export const MIN_PIN = 8;
const WINDOW_MS = 15 * 60_000;
const MAX_TRIES = 8;

const digest = (x: string) => createHash("sha256").update(x).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export function configuredPin(env = process.env): string | null {
  const pin = env.APP_PIN?.trim() ?? "";
  return pin.length >= MIN_PIN ? pin : null;
}

/** The cookie proves the PIN was right without holding it. A new PIN or key ends it. */
export const cookieValue = (pin: string, env = process.env) =>
  createHmac("sha256", `${pin}\n${env.CR_API_KEY ?? ""}`).update("deckmate-unlock-1").digest("hex");

export function isUnlocked(cookie: string | undefined, env = process.env): boolean {
  const pin = configuredPin(env);
  return !!pin && !!cookie && same(cookie, cookieValue(pin, env));
}

const tries = new Map<string, { count: number; until: number }>();

/** Wrong tries are counted per server instance, which slows guessing down. */
export function tryPin(input: string, from: string, now = Date.now(), env = process.env): "ok" | "wrong-pin" | "too-many-tries" {
  const seen = tries.get(from);
  const entry = seen && seen.until > now ? seen : { count: 0, until: now + WINDOW_MS };
  if (entry.count >= MAX_TRIES) return "too-many-tries";
  const pin = configuredPin(env);
  if (pin && same(input.trim(), pin)) {
    tries.delete(from);
    return "ok";
  }
  if (tries.size > 1000) tries.clear();
  tries.set(from, { ...entry, count: entry.count + 1 });
  return "wrong-pin";
}
