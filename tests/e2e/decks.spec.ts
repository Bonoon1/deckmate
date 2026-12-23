import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { noSidewaysScroll, shot, tilesReadable, touchTargets } from "./checks";

const read = (name: string) => JSON.parse(readFileSync(`data/sample/${name}.json`, "utf8"));
const part = { games: 1400, accuracy: 0.557 };
const evaluation = (reliable: boolean) => ({
  accuracy: 0.561, baselineAccuracy: 0.524, logLoss: 0.681, baselineLogLoss: 0.692, trainGames: 9345, testGames: 3000,
  testFrom: "2026-12-21T00:01:00Z", testTo: "2026-12-22T05:10:00Z", unseenDecks: part, modes: { ranked: part, ladder: part },
  calibration: [{ predicted: 0.561, actual: 0.572, games: 1200 }],
  levels: { reliable, games: reliable ? 723 : 112, needed: 500, trained: 0.485, trainedError: 0.05, tested: 0.441, testedError: 0.09 },
});
/** A tested model; `weight` is what it learned about levels. */
const model = (weight: number | null, trainedAt = "2026-12-21T18:00:00Z") => ({
  ...read("model"), sample: false, version: `trained-${trainedAt}`, trainedAt, trainedTo: "2026-12-21T12:00:00Z", levelWeight: weight, evaluation: evaluation(weight !== null),
});
interface World {
  model?: object;
  cards?: number;
}
/** What the server sends next; a test can change it. */
async function open(page: Page, world: World = {}) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/player", (route) => {
    const player = read("player");
    if (world.cards) player.cards = player.cards.slice(0, world.cards);
    return route.fulfill({ json: { fetchedAt: new Date().toISOString(), player, battles: read("battlelog"), cards: read("cards").items, stats: { ...read("stats"), sample: false }, ...(world.model ? { model: world.model } : {}) } });
  });
  await page.goto("/");
  await page.getByLabel("Player tag").fill("#2PYLQ");
  await page.getByRole("button", { name: "Look up player" }).click();
  await expect(page.getByRole("heading", { name: "Sample Player" }).first()).toBeVisible();
  return errors;
}
const check = async (page: Page) => {
  await noSidewaysScroll(page);
  await touchTargets(page);
  await tilesReadable(page);
};
const tab = (page: Page, name: string) => page.getByRole("group", { name: "Decks" }).getByRole("button", { name });
const last = (page: Page) => page.locator(".messages > li").last();
async function ask(page: Page, text: string) {
  await page.getByLabel("Message").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".from-me").last()).toContainText(text);
  await expect(page.locator(".messages > li").last().getByRole("status")).toHaveCount(0);
  return last(page);
}

for (const width of [375, 430])
  test(`Clan War and upgrades at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const errors = await open(page, { model: model(0.485) });
    await page.getByRole("link", { name: "Decks", exact: true }).click();
    await tab(page, "Clan War").click();
    await expect(page.getByRole("heading", { name: "Clan War decks" })).toBeVisible();
    await expect(page.locator(".deck")).toHaveCount(4);
    const cards = await page.locator(".deck .tile-name").allTextContents();
    expect(cards).toHaveLength(32);
    expect(new Set(cards).size).toBe(32);
    // The own trophies decide, so there is no mode to choose, and the mode elsewhere changes nothing.
    await expect(page.getByRole("button", { name: "Trophy Road" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Ranked" })).toHaveCount(0);
    await expect(page.getByText("You have 7,630 trophies")).toBeVisible();
    await shot(page, `${width}-war`);
    const rates = () => page.locator(".deck").evaluateAll((all) => all.map((d) => d.querySelector(".figure-value")!.textContent));
    const before = await rates();
    await page.locator(".deck").first().getByRole("button", { name: "Win rate" }).click();
    await expect(page.locator(".explain").first()).toContainText(/played most at .* trophies/);
    await tab(page, "For you").click();
    await expect(page.getByRole("button", { name: "Ranked" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Trophy Road" }).click();
    await tab(page, "Clan War").click();
    await expect(page.locator(".deck")).toHaveCount(4);
    expect(await rates()).toEqual(before);
    await check(page);

    await tab(page, "Upgrades").click();
    await expect(page.getByRole("heading", { name: "Best upgrades" })).toBeVisible();
    await expect(page.locator(".upgrades li").first()).toContainText(/Level \d+ → \d+/);
    await expect(page.locator(".upgrades li").first()).toContainText(/\+\d\.\d/);
    await shot(page, `${width}-upgrades`);
    await check(page);
    // The app remembers which part was open.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Best upgrades" })).toBeVisible();

    await page.goto("/model");
    await expect(page.getByRole("heading", { name: "What a card level is worth" })).toBeVisible();
    await expect(page.getByText("newer battles agree")).toBeVisible();
    await expect(page.getByRole("row", { name: "Learned from training battles 61.9% 59.5% to 64.2%" })).toBeVisible();
    await shot(page, `${width}-model-levels`);
    await check(page);
    expect(errors).toEqual([]);
  });

test("no upgrade advice when nobody knows what a level is worth", async ({ page }) => {
  const world: World = {};
  await open(page, world);
  await page.getByRole("link", { name: "Decks", exact: true }).click();
  await tab(page, "Upgrades").click();
  await expect(page.getByText("There is no tested model in use yet")).toBeVisible();
  await expect(page.locator(".upgrades")).toHaveCount(0);
  await shot(page, "upgrades-none", false);
  world.model = model(null);
  await page.goto("/");
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByText("Live, tested model")).toBeVisible();
  await page.goto("/decks");
  await expect(page.getByText("Only 112 of the newest battles had a real level difference, and at least 500 are needed")).toBeVisible();
  await expect(page.locator(".upgrades")).toHaveCount(0);
  await page.getByRole("link", { name: "Chat" }).click();
  await expect(await ask(page, "welke kaart moet ik upgraden?")).toContainText("Ik kan nog geen upgradeadvies geven");
});

test("Clan War explains what is missing", async ({ page }) => {
  await open(page, { cards: 25 });
  await page.getByRole("link", { name: "Decks", exact: true }).click();
  await tab(page, "Clan War").click();
  await expect(page.getByText("Four decks without a shared card are not possible yet")).toBeVisible();
  await expect(page.getByText("32 cards the app can use: you have 25")).toBeVisible();
  await expect(page.locator(".deck")).toHaveCount(0);
  await shot(page, "war-short", false);
});

for (const width of [375, 430])
  test(`every tool from the chat at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const errors = await open(page, { model: model(0.485) });
    await page.getByRole("link", { name: "Chat" }).click();
    await shot(page, `${width}-chat-tools-1`, false);
    await expect((await ask(page, "Best decks for me")).locator(".deck")).toHaveCount(5);
    await expect(last(page).locator(".figures")).toHaveCount(0);
    await shot(page, `${width}-chat-tools-2`, false);
    await last(page).getByText("Figures, save and discuss").first().click();
    await expect(last(page).locator(".figures")).toHaveCount(1);
    await check(page);
    await expect((await ask(page, "maak mijn clan war decks")).locator(".deck")).toHaveCount(4);
    expect(new Set(await last(page).locator(".tile-name").allTextContents()).size).toBe(32);
    await expect(await ask(page, "welke kaart moet ik eerst upgraden?")).toContainText(/level \d+ naar \d+: \+\d/);
    await expect(await ask(page, "hoe doet mijn deck het tegen Hog?")).toContainText(/Hog Rider/);
    await expect((await ask(page, "maak een deck af met Hog Rider en Musketeer")).getByRole("listitem", { name: /^Hog Rider/ }).first()).toBeVisible();
    await shot(page, `${width}-chat-tools-3`, false);
    await check(page);

    // A wish in the chat counts on every screen.
    await expect(await ask(page, "Never use Hog Rider")).toContainText("out of every deck from now on");
    await ask(page, "set cycle priority to high");
    await page.getByRole("link", { name: "Decks", exact: true }).click();
    await expect(page.getByText("Preferences: 1 card excluded, 1 priority set")).toBeVisible();
    await expect(page.locator(".deck").first()).toBeVisible();
    await expect(page.locator(".deck").getByRole("listitem", { name: /^Hog Rider/ })).toHaveCount(0);
    await page.getByRole("link", { name: "Chat" }).click();
    await expect(await ask(page, "Hog Rider mag weer")).toContainText("weer gebruiken");
    await page.getByRole("link", { name: "Tools" }).click();
    await page.getByRole("button", { name: "Preferences" }).click();
    await expect(page.getByRole("button", { name: /^Allow / })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

test("a saved idea is worked out again after a new model", async ({ page }) => {
  const world: World = { model: model(null) };
  const errors = await open(page, world);
  await page.getByRole("link", { name: "Chat" }).click();
  const answer = await ask(page, "bouw iets rond Hog en Tesla");
  const title = await answer.getByRole("heading").first().textContent();
  await answer.getByRole("button", { name: "Save idea" }).click();
  await page.getByRole("link", { name: "Saved" }).click();
  const idea = page.locator(".saved-item").first();
  await idea.locator("summary").first().click();
  await expect(idea.locator(".deck").first()).toBeVisible();
  // Nothing changed yet, so there is nothing to work out again.
  await expect(page.getByText("With the newest model")).toHaveCount(0);

  // The same model, but Hog Rider has become a lot worse.
  const newer = model(null, "2026-12-23T18:00:00Z") as unknown as { members: { cards: Record<string, number> }[] };
  for (const m of newer.members) m.cards["26000021"] = (m.cards["26000021"] ?? 0) - 0.8;
  world.model = newer;
  await page.goto("/");
  await page.getByRole("button", { name: "Refresh" }).click();
  await page.waitForFunction(() => localStorage.getItem("deckmate-live")?.includes("trained-2026-12-23"));
  await page.getByRole("link", { name: "Saved" }).click();
  await idea.locator("summary").first().click();
  await expect(page.getByRole("heading", { name: "With the newest model" })).toBeVisible();
  await expect(idea).toContainText(new RegExp(`${title}: [\\d.]+%, was [\\d.]+% toen je het bewaarde`));
  await expect(page.getByRole("heading", { name: "The answer you saved" })).toBeVisible();
  await shot(page, "saved-idea-renewed");
  await check(page);
  expect(errors).toEqual([]);
});
