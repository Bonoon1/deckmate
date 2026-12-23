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

export async function forgetStored(): Promise<void> {
  localStorage.removeItem(OLD_KEY);
  await caches.delete(CACHE).catch(() => false);
}
