import { expect, test, type Page } from "@playwright/test";
import { accessible, noSidewaysScroll, readableAnywhere, shot, stored, touchTargets } from "./checks";

test.use({ baseURL: "http://localhost:3101" });

const DAY = 24 * 3600_000;
const open = async (page: Page) => {
  await page.route("https://api-assets.clashroyale.com/**", (route) => route.abort());
  await page.goto("/");
  await page.getByLabel("Player tag").fill("#2PYLQ");
  await page.getByRole("button", { name: "Look up player" }).click();
  await page.getByLabel("App PIN").fill("e2e-test-pin");
  await page.getByRole("button", { name: "Look up player" }).click();
  await expect(page.getByRole("heading", { name: "Mock Player" }).first()).toBeVisible();
  await expect.poll(() => stored(page)).toContain("Mock Player");
};
/** Makes what the device keeps older, as if the app was closed for days. */
const makeOld = (page: Page) =>
  page.evaluate(async (day) => {
    const cache = await caches.open("deckmate-data");
    const live = await (await cache.match("/live.json"))!.json();
    const old = (days: number) => new Date(Date.now() - days * day).toISOString();
    live.fetchedAt = old(2);
    live.stats.updatedAt = old(5);
    await cache.put("/live.json", new Response(JSON.stringify(live)));
  }, DAY);

test("old data gives a warning on every screen, until a refresh works", async ({ page }) => {
  await open(page);
  await makeOld(page);
  await page.route("**/api/player", (route) => route.fulfill({ status: 503, json: { error: "maintenance" } }));
  for (const path of ["/decks", "/tools", "/meta", "/model", "/saved", "/chat", "/"]) {
    await page.goto(path);
    await expect(page.getByText(/^Your cards and battles are from/)).toBeVisible();
    await expect(page.getByText(/^The newest collected battles are from/)).toBeVisible();
    await noSidewaysScroll(page);
    if (path === "/chat" || path === "/decks") await shot(page, `old-data${path.replace("/", "-")}`, false);
  }
  await expect(page.getByText("The game is down for maintenance")).toBeVisible();
  await page.unroute("**/api/player");
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByText(/^Your cards and battles are from/)).toHaveCount(0);
});

test("a refresh gets the collected data only when it is new, and keeps it when it cannot be read", async ({ page }) => {
  await open(page);
  const before = JSON.parse(await stored(page));
  expect(before.stats.updatedAt).toBeTruthy();
  const answer = page.waitForResponse("**/api/player");
  await page.getByRole("button", { name: "Refresh" }).click();
  expect(await (await answer).json()).toMatchObject({ stats: null, player: { name: "Mock Player" } });
  await expect.poll(async () => JSON.parse(await stored(page)).fetchedAt).not.toBe(before.fetchedAt);
  expect(JSON.parse(await stored(page)).stats).toEqual(before.stats);
  await page.goto("/meta");
  await expect(page.getByText("These are counts of real battles")).toBeVisible();
});

test("a player from before this version is still there, and moves along", async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const kept = await (await caches.open("deckmate-data")).match("/live.json");
    localStorage.setItem("deckmate-live", await kept!.text());
    await caches.delete("deckmate-data");
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Mock Player" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect.poll(() => stored(page)).toContain("Mock Player");
  expect(await page.evaluate(() => localStorage.getItem("deckmate-live"))).toBeNull();
});

test("a device that is locked again asks only for the PIN", async ({ page, context }) => {
  await open(page);
  await context.clearCookies();
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByText("Live data is locked again on this device.")).toBeVisible();
  await expect(page.getByLabel("Player tag")).toHaveValue("#2PYLQ");
  await accessible(page, "asking for the PIN again");
  await page.getByLabel("App PIN").fill("e2e-test-pin");
  await page.getByRole("button", { name: "Look up player" }).click();
  await expect(page.getByLabel("App PIN")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Mock Player" }).first()).toBeVisible();
});

test("a screen that fails says so, offers a way out, and loses nothing that was saved", async ({ page }) => {
  await open(page);
  await page.locator(".deck").getByRole("button", { name: "Save", exact: true }).click();
  // Working out any deck goes wrong now, as it would with damaged data.
  await page.addInitScript(() => {
    const original = Array.prototype.toSorted;
    Array.prototype.toSorted = function (...args) {
      if (sessionStorage.getItem("break")) throw new Error("broken on purpose");
      return original.apply(this, args);
    };
  });
  const broken = (yes: boolean) => page.evaluate((yes) => (yes ? sessionStorage.setItem("break", "yes") : sessionStorage.removeItem("break")), yes);
  await broken(true);
  await page.goto("/decks");
  const failed = page.getByRole("heading", { name: "This screen failed" });
  await expect(failed).toBeVisible();
  await shot(page, "failed-screen", false);
  await accessible(page, "a failed screen");
  await touchTargets(page);
  await broken(false);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".deck")).toHaveCount(5);

  await broken(true);
  await page.goto("/saved");
  await page.locator(".saved-item summary").first().click();
  await expect(failed).toBeVisible();
  await page.getByRole("button", { name: "Remove the player data" }).click();
  await expect(page.locator(".saved-item")).toHaveCount(1);
  expect(await stored(page)).toBe("");
  await broken(false);
  await page.goto("/");
  await expect(page.getByLabel("Player tag")).toBeVisible();
});

test("the screens without a player are accessible", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Player tag")).toBeVisible();
  await accessible(page, "tag form");
  await page.goto("/decks");
  await expect(page.getByRole("link", { name: "Enter your player tag" })).toBeVisible();
  await accessible(page, "no player");
  await page.goto("/nothing-here");
  await expect(page.getByRole("heading", { name: "This page does not exist" })).toBeVisible();
  await accessible(page, "unknown page");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`every colour of text can be read at every point of the backdrop, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    // The waves move a little with the open tab.
    for (const screen of ["/", "/meta", "/saved"]) {
      await page.goto(screen);
      await expect(page.locator(".nav a[aria-current]")).toBeVisible();
      await readableAnywhere(page);
    }
  });
  const start = async (page: Page) => {
    await page.emulateMedia({ colorScheme });
    await open(page);
    return (where: string) => accessible(page, where);
  };
  test(`Player, Decks and Chat are accessible, ${colorScheme}`, async ({ page }) => {
    const check = await start(page);
    await page.locator(".battles summary").nth(3).click();
    await check("Player");
    await page.goto("/decks");
    await expect(page.locator(".deck")).toHaveCount(5);
    await page.locator(".figure").first().click();
    await page.locator(".deck").first().getByRole("button", { name: "Save", exact: true }).click();
    await check("Decks");
    await page.getByRole("button", { name: "Clan War" }).click();
    await expect(page.locator(".deck, .banner:not(.notices)").first()).toBeVisible();
    await check("Clan War");
    await page.getByRole("button", { name: "Upgrades" }).click();
    await check("Upgrades");
    await page.goto("/chat");
    await expect(page.getByText("With Gemini AI")).toBeVisible();
    await page.getByRole("button", { name: "Best decks for me" }).click();
    await expect(page.locator(".messages .deck").first()).toBeVisible();
    await check("Chat");
    await page.goto("/saved");
    await page.locator(".saved-item summary").first().click();
    await page.getByRole("button", { name: "Rename" }).first().click();
    await check("Saved");
  });
  test(`Tools, Meta and Predictions are accessible, ${colorScheme}`, async ({ page }) => {
    const check = await start(page);
    await page.goto("/tools");
    for (const tab of ["Your deck", "Matchups", "Preferences"]) {
      await page.getByRole("button", { name: tab, exact: true }).click();
      await check(`Tools, ${tab}`);
    }
    await page.getByRole("button", { name: "Exclude a card" }).click();
    await check("Tools, choosing a card");
    await page.getByRole("button", { name: "Your deck", exact: true }).click();
    await page.getByRole("button", { name: /My current deck/ }).click();
    await page.getByRole("button", { name: "Matchups", exact: true }).click();
    await page.locator(".against > li > button").first().click();
    await expect(page.locator(".against article").first()).toBeVisible();
    await check("Tools, against each win condition");
    await page.goto("/meta");
    await expect(page.locator(".card-table")).toBeVisible();
    await check("Meta");
    await page.goto("/model");
    await expect(page.getByText("Trial run.")).toBeVisible();
    await check("Predictions");
  });
}
