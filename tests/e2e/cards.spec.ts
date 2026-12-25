import { expect, test, type Page } from "@playwright/test";
import { accessible, noSidewaysScroll, playerStored, shot, tilesReadable, touchTargets } from "./checks";
import { read, trained } from "./trained";

async function open(page: Page, model: object | null = trained(), stats: object = { ...read("stats"), sample: false }) {
  const body = { fetchedAt: new Date().toISOString(), player: read("player"), battles: read("battlelog"), cards: read("cards").items, stats, model };
  await page.route("**/api/player", (route) => route.fulfill({ json: body }));
  await page.goto("/");
  await page.getByLabel("Player tag").fill("#2PYLQ");
  await page.getByRole("button", { name: "Look up player" }).click();
  await expect(page.getByRole("heading", { name: "Sample Player" }).first()).toBeVisible();
  await playerStored(page);
}
const check = async (page: Page, where: string) => {
  await noSidewaysScroll(page);
  await touchTargets(page);
  await tilesReadable(page);
  await accessible(page, where);
};
const title = (page: Page, name: string) => expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();

for (const width of [375, 430])
  test(`from the meta to a card and on to its partners at ${width}px`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width, height: 812 });
    await open(page);
    await page.getByRole("link", { name: "Meta" }).click();
    // The player plays Ranked, so that is what opens.
    await expect(page.getByRole("button", { name: "Ranked" })).toHaveAttribute("aria-pressed", "true");
    await page.getByText("Find a card").click();
    await page.getByLabel("Search cards").fill("hog");
    await expect(page.locator(".picker .tile").first()).toBeVisible();
    await check(page, "Meta, finding a card");
    await shot(page, `${width}-card-0-meta`);
    await page.getByRole("button", { name: /^Open Hog Rider/ }).click();
    await title(page, "Hog Rider");
    expect(new URL(page.url()).search).toMatch(/^\?id=26000021&mode=ranked$/);
    await expect(page.getByText("You are at League 4 (Champion)")).toBeVisible();
    await expect(page.getByRole("navigation").getByRole("link", { name: "Meta" })).toHaveAttribute("aria-current", "page");

    const partners = page.getByRole("table", { name: "Best partners" });
    const counters = page.getByRole("table", { name: "Best counters" });
    const strong = page.getByRole("table", { name: "Good against" });
    await expect(partners.getByRole("row")).not.toHaveCount(0);
    // Counters cost points, and the strongest comes first.
    const points = async (table: typeof counters) => (await table.locator("tbody td:last-child").allTextContents()).map((t) => Number(t.replace("−", "-")));
    const lost = await points(counters);
    expect(lost.length).toBeGreaterThan(1);
    expect(Math.max(...lost)).toBeLessThan(0);
    expect(lost).toEqual(lost.toSorted((a, b) => a - b));
    expect(Math.min(...(await points(strong)))).toBeGreaterThan(0);
    // Newer Ranked battles did not confirm what pairs add, so there it stays out.
    await expect(page.getByText("newer Ranked battles did not confirm it")).toBeVisible();
    await expect(page.locator(".deck").first().getByRole("link", { name: /^Hog Rider/ })).toBeVisible();
    await shot(page, `${width}-card-1-ranked`);
    await check(page, "a card in Ranked");

    await page.getByRole("button", { name: "Trophy Road" }).click();
    await expect(page.getByText(/^You are at [\d,]+ trophies$/)).toBeVisible();
    expect(new URL(page.url()).searchParams.get("mode")).toBe("ladder");
    await expect(page.getByRole("table", { name: "Wins a little more with" })).toBeVisible();
    await shot(page, `${width}-card-2-ladder`);
    await check(page, "a card on Trophy Road");

    // Every card in a list leads to its own page, in the same mode, and back again.
    const next = counters.getByRole("link").first();
    const name = (await next.textContent())!;
    await next.click();
    await title(page, name);
    await expect(page.getByRole("button", { name: "Trophy Road" })).toHaveAttribute("aria-pressed", "true");
    // What beats Hog Rider says the same about it, from the other side.
    await expect(strong.getByRole("row", { name: /^Hog Rider/ }).locator("td").last()).toHaveText(`+${Math.abs((lost)[0]!).toFixed(1)}`);
    await page.getByRole("button", { name: "Back" }).click();
    await title(page, "Hog Rider");
    await expect(page.getByRole("button", { name: "Trophy Road" })).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await title(page, "Hog Rider");
    // The choice on this page is only for looking around.
    await page.getByRole("link", { name: "Decks", exact: true }).click();
    await expect(page.getByText("You are at League 4 (Champion)")).toBeVisible();
    expect(errors).toEqual([]);
  });

test("the table on the meta screen leads to a card in the mode that is shown", async ({ page }) => {
  await open(page);
  await page.goto("/meta");
  await page.getByRole("button", { name: "Trophy Road" }).click();
  const row = page.locator(".card-table tbody a").nth(2);
  const name = (await row.textContent())!;
  await row.click();
  await title(page, name);
  await expect(page.getByRole("button", { name: "Trophy Road" })).toHaveAttribute("aria-pressed", "true");
});

test("a card in any deck opens its page, in the mode that is shown", async ({ page }) => {
  await open(page);
  const tap = async (tile: ReturnType<Page["locator"]>, mode: string) => {
    const name = (await tile.locator(".tile-name").textContent())!;
    await tile.click();
    await title(page, name);
    await expect(page.getByRole("button", { name: mode })).toHaveAttribute("aria-pressed", "true");
  };
  await tap(page.locator(".deck .tile").first(), "Ranked");
  await page.goto("/meta");
  await page.getByRole("button", { name: "Trophy Road" }).click();
  await tap(page.locator(".deck .tile").nth(9), "Trophy Road");
  // From a deck on that page on to the next card, but its own card at the top leads nowhere.
  await expect(page.locator(".card-head a")).toHaveCount(0);
  await tap(page.locator(".deck .tile").nth(2), "Trophy Road");
  await page.goto("/decks");
  await page.getByRole("button", { name: "Crown Series" }).click();
  await tap(page.locator(".deck .tile").first(), "Ranked");
  // On the Tools screen a tap still takes a card out.
  await page.goto("/tools");
  await page.getByRole("button", { name: /My current deck/ }).click();
  await page.getByRole("button", { name: /^Take out/ }).first().click();
  await expect(page.getByRole("heading", { name: "7 of 8 cards" })).toBeVisible();
});

test("a card without enough data says so instead of guessing", async ({ page }) => {
  // No trained model, and one card that was hardly played.
  const stats = { ...read("stats"), sample: false };
  const rare = 26000000;
  for (const mode of Object.values(stats.modes) as { periods: { cards: number[][] }[]; decks: { cards: number[] }[]; heights: { decks: { cards: number[] }[] }[] }[]) {
    for (const p of mode.periods) p.cards = p.cards.map((c) => (c[0] === rare ? [rare, 12, 9] : c));
    mode.decks = mode.decks.filter((d) => !d.cards.includes(rare));
    for (const h of mode.heights) h.decks = h.decks.filter((d) => !d.cards.includes(rare));
  }
  await open(page, null, stats);
  await page.goto(`/card?id=${rare}`);
  await title(page, "Knight");
  await expect(page.getByText("A win rate needs at least 50 games.")).toBeVisible();
  await expect(page.getByText("Too few popular decks hold Knight to say what belongs with it.")).toBeVisible();
  await expect(page.getByText("There is no trained model in use yet")).toBeVisible();
  await expect(page.getByText("None of the popular Ranked decks holds Knight.")).toBeVisible();
  await shot(page, "card-3-little-data");
  await check(page, "a card without enough data");
  await page.goto("/card?id=1");
  await expect(page.getByText("The app does not know this card.")).toBeVisible();
  await accessible(page, "an unknown card");
  await page.getByRole("link", { name: "See all cards" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Meta" })).toBeVisible();
});

test("a card in dark mode, and without a player", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/card?id=26000021");
  await expect(page.getByRole("link", { name: "Enter your player tag" })).toBeVisible();
  await accessible(page, "a card without a player");
  await open(page);
  await page.goto("/card?id=26000021&mode=ladder");
  await title(page, "Hog Rider");
  await check(page, "a card in dark mode");
  await shot(page, "dark-card");
});
