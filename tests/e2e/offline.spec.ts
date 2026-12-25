import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { playerStored, shot, stored, touchTargets } from "./checks";

test.use({ baseURL: "http://localhost:3101", serviceWorkers: "allow" });

const open = async (page: Page) => {
  await page.goto("/");
  await page.getByLabel("Player tag").fill("#2PYLQ");
  await page.getByRole("button", { name: "Look up player" }).click();
  await page.getByLabel("App PIN").fill("e2e-test-pin");
  await page.getByRole("button", { name: "Look up player" }).click();
  await expect(page.getByRole("heading", { name: "Mock Player" }).first()).toBeVisible();
  await playerStored(page);
};
const nav = (page: Page, name: string) => page.getByRole("navigation").getByRole("link", { name }).click();

/** Cuts the connection for the page and for the service worker, and proves it. */
async function disconnect(context: BrowserContext, page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  const [worker] = context.serviceWorkers();
  const reached = await worker!.evaluate(() => fetch("/api/health").then(() => true, () => false));
  expect(reached).toBe(false);
}

test("the whole app opens and works without a connection", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page);
  await page.locator(".deck").getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => stored(page)).toContain("Mock Player");
  await disconnect(context, page);

  // Opened again, like an app that was closed. No other screen has been open before.
  const again = await context.newPage();
  again.on("pageerror", (e) => errors.push(e.message));
  await page.close();
  await again.goto("/");
  await expect(again.getByRole("heading", { name: "Mock Player" }).first()).toBeVisible();
  await expect(again.getByText("You are offline.")).toBeVisible();
  await shot(again, "offline-1-player", false);
  await again.getByRole("button", { name: "Refresh" }).click();
  await expect(again.getByText("No connection. Check your internet")).toBeVisible();

  await nav(again, "Saved");
  await again.locator(".saved-item summary").first().click();
  await expect(again.locator(".deck .tile")).toHaveCount(8);
  await expect(again.locator(".deck .figure").first()).toContainText("%");
  await shot(again, "offline-2-saved");
  await touchTargets(again);

  await nav(again, "Decks");
  await expect(again.locator(".deck")).toHaveCount(5);
  await again.getByRole("button", { name: "Crown Series" }).click();
  await expect(again.locator(".deck, .banner:not(.notices)").first()).toBeVisible();
  await shot(again, "offline-5-series");
  await nav(again, "Tools");
  await expect(again.getByRole("heading", { name: "Tools" })).toBeVisible();
  await nav(again, "Meta");
  await expect(again.getByText("These are counts of real battles")).toBeVisible();
  // A card has an address of its own, that no screen asked for before.
  const card = again.locator(".card-table a").first();
  const name = (await card.textContent())!;
  await card.click();
  await expect(again.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
  await again.locator(".card-table a").first().click();
  await expect(again.getByRole("heading", { level: 1, name, exact: true })).toHaveCount(0);
  await expect(again.getByRole("heading", { name: "Popular decks with it" })).toBeVisible();
  await shot(again, "offline-4-card");
  const tile = again.locator(".deck .tile").nth(1);
  const inDeck = (await tile.locator(".tile-name").textContent())!;
  await tile.click();
  await expect(again.getByRole("heading", { level: 1, name: inDeck, exact: true })).toBeVisible();
  await nav(again, "Chat");
  await expect(again.getByText("Simple chat: fixed rules, no AI")).toBeVisible();
  await again.getByLabel("Message").fill("bouw iets rond Hog en Tesla");
  await again.getByRole("button", { name: "Send" }).click();
  await expect(again.locator(".messages > li").last()).toContainText("Wat er zwak aan is");
  await shot(again, "offline-3-chat", false);

  // Every screen also opens on its own, and the app comes back by itself.
  for (const path of ["/decks", "/tools", "/meta", "/card?id=26000021", "/model", "/saved", "/chat"]) {
    await again.goto(path);
    await expect(again.getByRole("heading", { level: 1 })).toBeVisible();
  }
  await context.setOffline(false);
  await again.goto("/");
  await expect(again.getByText("You are offline.")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a server that does not answer does not keep the app from opening", async ({ page, context }) => {
  await open(page);
  await expect.poll(() => stored(page)).toContain("Mock Player");
  await page.evaluate(() => navigator.serviceWorker.ready);
  const [worker] = context.serviceWorkers();
  // The connection is there, but nothing ever comes back.
  await worker!.evaluate(() => {
    self.fetch = () => new Promise(() => {});
  });
  const start = Date.now();
  await page.goto("/saved");
  await expect(page.getByRole("heading", { name: "Saved" })).toBeVisible();
  expect(Date.now() - start).toBeLessThan(8000);
});

test("a new build replaces the copy of the one before", async ({ page, context }) => {
  await open(page);
  await expect.poll(() => stored(page)).toContain("Mock Player");
  await page.evaluate(() => navigator.serviceWorker.ready);
  const copies = (on: Page) => on.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith("app-")));
  const [before] = await copies(page);
  await page.evaluate(() => navigator.serviceWorker.register("/sw.js?v=next-build"));
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)).toBe(true);
  // As long as the app is open, it keeps its own files.
  expect(await copies(page)).toContain(before);
  await page.goto("about:blank");
  await page.close();
  const again = await context.newPage();
  await again.goto("/icon-512.png");
  await expect.poll(() => copies(again)).toEqual(["app-next-build"]);
  // What was saved and the player are not part of that copy.
  expect(await stored(again)).toContain("Mock Player");
});
