/**
 * The player, the collected battles and the model. Too large for localStorage:
 * Safari stops at 5 MB there, and this has to survive for use without a connection.
 */
const CACHE = "deckmate-data";
const PATH = "/live.json";
/** Where it was kept before. */
const OLD_KEY = "deckmate-live";

export async function readStored(): Promise<unknown> {
  try {
    const kept = await (await caches.open(CACHE)).match(PATH);
    if (kept) return await kept.json();
  } catch {
    // Then there may still be something in the old place.
  }
  try {
    return JSON.parse(localStorage.getItem(OLD_KEY) ?? "null");
  } catch {
    return null;
  }
}

/** Whether it worked. */
export async function writeStored(data: unknown): Promise<boolean> {
  try {
    await (await caches.open(CACHE)).put(PATH, new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } }));
    localStorage.removeItem(OLD_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Battles are kept per player, so a look at someone else never loses them. */
const battlesOf = (tag: string) => `/battles/${encodeURIComponent(tag)}.json`;
export async function readKept(tag: string): Promise<unknown> {
  try {
    return await (await (await caches.open(CACHE)).match(battlesOf(tag)))?.json();
  } catch {
    return null;
  }
}
/** When this fails, the battles the game still has come back with the next refresh. */
export async function writeKept(tag: string, battles: unknown): Promise<void> {
  try {
    await (await caches.open(CACHE)).put(battlesOf(tag), new Response(JSON.stringify(battles), { headers: { "Content-Type": "application/json" } }));
  } catch {
    // Nothing on the screen depends on it now.
  }
}

export async function forgetStored(): Promise<void> {
  localStorage.removeItem(OLD_KEY);
  await caches.delete(CACHE).catch(() => false);
}
