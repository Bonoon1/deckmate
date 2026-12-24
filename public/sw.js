/**
 * Keeps the app itself on the device, so it opens without a connection. It never
 * touches player data or answers of the server. The version comes from the address:
 * each build registers its own, which replaces the copy before it.
 */
const PREFIX = "app-";
const CACHE = PREFIX + new URL(location.href).searchParams.get("v");
const PAGES = ["/", "/decks", "/tools", "/meta", "/card", "/model", "/chat", "/saved"];
const FILES = ["/manifest.webmanifest", "/icon-192.png", "/apple-icon.png"];
/** A connection this slow counts as none when there is a copy. */
const PATIENCE_MS = 4000;

/** Stores the pages, and every script, style and font they name, also what they only load later. */
async function keepApp() {
  const cache = await caches.open(CACHE);
  const seen = new Set([...PAGES, ...FILES]);
  const keep = async (path) => {
    const response = await fetch(path);
    const page = PAGES.includes(path);
    // On a preview behind a login, a page can turn out to be the login screen.
    if (!response.ok || response.redirected) {
      if (page) throw new Error(`${path} cannot be kept`);
      return [];
    }
    const text = page || path.endsWith(".js") ? await response.clone().text() : "";
    await cache.put(path, response);
    return [...text.matchAll(/\bstatic\/[\w.~/-]+\.(?:js|css|woff2)\b/g)].map(([file]) => `/_next/${file}`);
  };
  for (let round = [...seen]; round.length; ) {
    const named = (await Promise.all(round.map(keep))).flat();
    round = [...new Set(named)].filter((path) => !seen.has(path));
    round.forEach((path) => seen.add(path));
  }
}

async function forgetOlder() {
  const older = (await caches.keys()).filter((name) => name.startsWith(PREFIX) && name !== CACHE);
  await Promise.all(older.map((name) => caches.delete(name)));
  await self.clients.claim();
}

/** The newest page when there is a connection, otherwise the copy. */
async function page(event, path) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(path);
  const fresh = fetch(event.request).then(async (response) => {
    if (response.ok && !response.redirected) await cache.put(path, response.clone());
    return response;
  });
  if (!kept) return fresh;
  event.waitUntil(fresh.catch(() => {}));
  const late = new Promise((done) => setTimeout(done, PATIENCE_MS, kept));
  return Promise.race([fresh.then((response) => (response.status >= 500 ? kept : response), () => kept), late]);
}

/** These files never change under the same name. */
async function file(request) {
  const cache = await caches.open(CACHE);
  const kept = await cache.match(request, { ignoreSearch: true });
  if (kept) return kept;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

// A new version waits until the app is closed, so a screen never mixes files of two builds.
self.addEventListener("install", (event) => event.waitUntil(keepApp()));
self.addEventListener("activate", (event) => event.waitUntil(forgetOlder()));
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== location.origin) return;
  if (pathname.startsWith("/_next/static/") || FILES.includes(pathname)) event.respondWith(file(request));
  else if (request.mode === "navigate" && PAGES.includes(pathname)) event.respondWith(page(event, pathname));
});
