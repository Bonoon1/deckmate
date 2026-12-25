import { expect, test, type Page } from "@playwright/test";
import { accessible, noSidewaysScroll, playerStored, shot, tilesReadable, touchTargets } from "./checks";
import { read, trained } from "./trained";

async function open(page: Page, { cards, trophies }: { cards?: number; trophies?: number } = {}) {
  const player = read("player");
  // Spread over the list, so there are troops, buildings and spells among them.
  if (cards) player.cards = Array.from({ length: cards }, (_, i) => player.cards[Math.floor((i * player.cards.length) / cards)]);
  if (trophies) Object.assign(player, { trophies, bestTrophies: trophies });
  const body = { fetchedAt: new Date().toISOString(), player, battles: read("battlelog"), cards: read("cards").items, stats: { ...read("stats"), sample: false }, model: trained() };
  await page.route("**/api/player", (route) => route.fulfill({ json: body }));
  await page.goto("/");
  await page.getByLabel("Player tag").fill("#2PYLQ");
  await page.getByRole("button", { name: "Look up player" }).click();
  await expect(page.getByRole("heading", { name: "Sample Player" }).first()).toBeVisible();
  await playerStored(page);
  await page.getByRole("link", { name: "Decks", exact: true }).click();
  await page.getByRole("button", { name: "Crown Series" }).click();
  await expect(page.getByRole("heading", { name: "Crown Series decks" })).toBeVisible();
}
const check = async (page: Page, where: string) => {
  await noSidewaysScroll(page);
  await touchTargets(page);
  await tilesReadable(page);
  await accessible(page, where);
};
const names = (page: Page) => page.locator(".deck .tile-name").allTextContents();
const levels = async (page: Page) => (await page.locator(".deck .tile-level").allTextContents()).map((t) => Number(t.replace("Lv ", "")));
const league = (page: Page) => page.getByLabel(/^Your Crown Series league/);

for (const width of [375, 430])
  test(`Crown Series decks at ${width}px`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width, height: 812 });
    await open(page);
    // Four decks and 32 different cards, at the player's own levels while no league is chosen.
    await expect(page.locator(".deck")).toHaveCount(4);
    expect(new Set(await names(page)).size).toBe(32);
    await expect(page.getByText("Cards are chosen by your own levels until you choose a league.")).toBeVisible();
    expect(Math.max(...(await levels(page)))).toBeGreaterThan(12);
    await expect(page.getByText("Crown Series opens at")).toHaveCount(0);
    await shot(page, `${width}-series-1`);
    await check(page, "Crown Series");

    // A league brings every level down to its cap.
    await league(page).selectOption({ label: "League 3, Mustache (up to level 12)" });
    await expect(page.getByText("a card above level 12 counts as level 12")).toBeVisible();
    await expect(page.locator(".deck")).toHaveCount(4);
    expect(Math.max(...(await levels(page)))).toBe(12);
    await page.getByRole("button", { name: "3 decks" }).click();
    await expect(page.locator(".deck")).toHaveCount(3);
    expect(new Set(await names(page)).size).toBe(24);
    await shot(page, `${width}-series-2`);
    await check(page, "Crown Series, three decks");

    // Trophy Road and Ranked have nothing to do with it: no choice here, and the one elsewhere changes nothing.
    const rates = () => page.locator(".deck .profile dd").allTextContents();
    const before = await rates();
    for (const mode of ["Trophy Road", "Ranked"]) await expect(page.getByRole("button", { name: mode })).toHaveCount(0);
    await expect(page.getByText("the decks played around you in Ranked, the mode you play most (League 4 (Champion))")).toBeVisible();
    await page.getByRole("button", { name: "For you" }).click();
    await page.getByRole("button", { name: "Trophy Road" }).click();
    await page.getByRole("button", { name: "Crown Series" }).click();
    await expect(page.locator(".deck")).toHaveCount(3);
    expect(await rates()).toEqual(before);
    await expect(page.getByRole("link", { name: "Exclude cards or set priorities" })).toBeVisible();

    // What is chosen is still there after closing the app, and a deck can be kept.
    await page.locator(".deck").first().getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator(".deck").first().getByRole("button", { name: "Saved" })).toBeDisabled();
    await page.reload();
    await expect(page.locator(".deck")).toHaveCount(3);
    await expect(league(page)).toHaveValue("3");
    await page.getByRole("navigation").getByRole("link", { name: "Saved" }).click();
    await expect(page.locator(".saved-item")).toHaveCount(1);
    expect(errors).toEqual([]);
  });

test("three decks when four are not possible, with what is missing", async ({ page }) => {
  await open(page, { cards: 30 });
  await expect(page.getByText("Four decks without a shared card are not possible yet")).toBeVisible();
  await expect(page.getByText("32 cards the app can use: you have 30")).toBeVisible();
  await expect(page.locator(".deck")).toHaveCount(3);
  await shot(page, "series-short-1");
  await check(page, "Crown Series, only three possible");
});

test("fewer decks than asked, or none at all", async ({ page }) => {
  // The search always fills a set by itself, so here the answer of the worker is cut short.
  await page.addInitScript(() => {
    const Real = window.Worker;
    window.Worker = class extends Real {
      override set onmessage(listener: ((e: MessageEvent) => void) | null) {
        super.onmessage = ({ data }: MessageEvent) => {
          const most = Number(sessionStorage.getItem("most") ?? 4);
          const result = Array.isArray(data.result?.decks) ? { ...data.result, decks: data.result.decks.slice(0, most) } : data.result;
          listener?.(new MessageEvent("message", { data: { ...data, result } }));
        };
      }
    };
  });
  await open(page);
  await expect(page.locator(".deck")).toHaveCount(4);
  for (const [most, text] of [
    [3, "There are only 3 decks without a shared card that fit your cards and preferences. That is enough to enter."],
    [1, "There is only 1 deck without a shared card that fits your cards and preferences. Crown Series needs at least 3."],
    [0, "There are no decks without a shared card that fit your cards and preferences. Crown Series needs at least 3."],
  ] as const) {
    await page.evaluate((n) => sessionStorage.setItem("most", String(n)), most);
    await page.reload();
    await expect(page.getByText(text)).toBeVisible();
    await expect(page.locator(".deck")).toHaveCount(most);
    await expect(page.getByText("chosen to be as strong as possible together")).toHaveCount(most ? 1 : 0);
    await check(page, `Crown Series with ${most} decks`);
  }
  await shot(page, "series-none");
});

test("no decks with too few cards or trophies, and it says why", async ({ page }) => {
  await open(page, { cards: 20, trophies: 5200 });
  await expect(page.getByText("Crown Series opens at 6,000 trophies. You have 5,200")).toBeVisible();
  await expect(page.getByText("24 cards the app can use: you have 20")).toBeVisible();
  await expect(page.locator(".deck")).toHaveCount(0);
  await shot(page, "series-short-2");
  await check(page, "Crown Series, too few cards");
});

test("Crown Series in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page);
  await expect(page.locator(".deck")).toHaveCount(4);
  await shot(page, "dark-series");
  await check(page, "Crown Series in dark mode");
});
