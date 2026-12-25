import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { noSidewaysScroll, playerStored, shot, tilesReadable, touchTargets } from "./checks";

const read = (name: string) => JSON.parse(readFileSync(`data/sample/${name}.json`, "utf8"));
/** The made-up player, with statistics that count as real, so heights are used. */
async function open(page: Page, errors: string[] = []) {
  page.on("pageerror", (e) => errors.push(e.message));
  const body = { fetchedAt: new Date().toISOString(), player: read("player"), battles: read("battlelog"), cards: read("cards").items, stats: { ...read("stats"), sample: false } };
  await page.route("**/api/player", (route) => route.fulfill({ json: body }));
  await page.goto("/");
  await page.getByLabel("Player tag").fill("#2PYLQ");
  await page.getByRole("button", { name: "Look up player" }).click();
  await expect(page.getByRole("heading", { name: "Sample Player" }).first()).toBeVisible();
  await playerStored(page);
}
const check = async (page: Page) => {
  await noSidewaysScroll(page);
  await touchTargets(page);
  await tilesReadable(page);
};
const winRate = (page: Page, deck = 0) => page.locator(".deck").nth(deck).locator(".figure-value").first().textContent();

for (const width of [375, 430])
  test(`deck tools at ${width}px`, async ({ page }) => {
    const errors: string[] = [];
    await page.setViewportSize({ width, height: 812 });
    await open(page, errors);
    await expect(page.getByText("League 4 of 7")).toBeVisible();
    await shot(page, `${width}-tools-0-league`);
    await check(page);
    const onPlayer = await winRate(page);
    await page.getByRole("link", { name: "Tools" }).click();
    await shot(page, `${width}-tools-1-empty`);
    await check(page);

    // The same deck gives the same figure on every screen.
    await page.getByRole("button", { name: /My current deck/ }).click();
    await expect(page.locator(".figure").first()).toBeVisible();
    expect(await winRate(page)).toBe(onPlayer);
    await expect(page.locator(".swaps li")).toHaveCount(4);
    await expect(page.getByRole("heading", { name: "Hardest and easiest" })).toBeVisible();
    await shot(page, `${width}-tools-2-deck`);
    await check(page);

    // A swap does to the win rate what it promised.
    const swap = page.locator(".swaps li").first();
    const promised = /→ ([\d.]+%)/.exec((await swap.locator("small").textContent())!)![1]!;
    await swap.getByRole("button").click();
    await expect(page.locator(".figure-value").first()).toHaveText(promised);

    // Taking a card out leaves the other Evolutions and Heroes as they were.
    const special = async () => (await page.locator(".deck").first().getByRole("button", { name: /^Take out .*(evolution|hero)/ }).allTextContents()).toSorted();
    const specials = await special();
    expect(specials).toHaveLength(3);
    // Then let the app fill the deck again.
    const kept = page.locator(".deck .tile").nth(1);
    const keptName = (await kept.locator(".tile-name").textContent())!;
    for (const n of [7, 6, 5]) {
      await page.locator(".deck").first().getByRole("button", { name: /^Take out/ }).last().click();
      await expect(page.getByRole("heading", { name: `${n} of 8 cards` })).toBeVisible();
    }
    // A card that is in the deck is not offered twice, and short names work.
    expect(await special()).toEqual(specials);
    await page.getByLabel("Search cards").fill(keptName);
    await expect(page.getByText(`You already picked ${keptName}.`)).toBeVisible();
    await page.getByLabel("Search cards").fill("mk");
    await expect(page.locator(".picker .tile")).toHaveCount(1);
    await shot(page, `${width}-tools-3-pick`);
    await check(page);
    await page.getByRole("button", { name: /^Add Mega Knight/ }).click();
    await page.getByRole("button", { name: "Find the best 2 cards" }).click();
    const results = page.locator(".results .deck");
    await expect(results.first()).toBeVisible();
    for (const name of [keptName, "Mega Knight"]) await expect(results.first().getByRole("link", { name: new RegExp(`^${name},`) })).toBeVisible();
    await expect(results.first().locator(".deck-facts")).toContainText(/^Added: [^,]+, [^,]+$/);
    await shot(page, `${width}-tools-4-finish`);
    await check(page);
    const best = await results.first().locator(".figure-value").first().textContent();
    await results.first().getByRole("button", { name: "Edit" }).click();
    await expect(page.locator(".figure-value").first()).toHaveText(best!);

    await page.getByRole("button", { name: "Matchups" }).click();
    const against = page.locator(".against > li");
    await expect(against).toHaveCount(6);
    const chances = async () => (await against.locator("strong").allTextContents()).map(parseFloat);
    expect(await chances()).toEqual((await chances()).toSorted((a, b) => a - b));
    await shot(page, `${width}-tools-5-against`);
    await check(page);
    // Behind a win condition are the popular decks, and one of them can join the comparison with the same figure.
    await page.getByRole("button", { name: /^Show all \d+ win conditions$/ }).click();
    expect(await against.count()).toBeGreaterThan(6);
    await against.filter({ hasText: "Hog Rider" }).getByRole("button").first().click();
    const popular = against.locator("article").first();
    const chance = /([\d.]+%)$/.exec((await popular.getByRole("heading").textContent())!)![1]!;
    await shot(page, `${width}-tools-5-against-open`);
    await check(page);
    await popular.getByRole("button", { name: /^Compare with/ }).click();
    await expect(popular.getByText("Compared below")).toBeVisible();
    await expect(page.locator(".versus p strong").first()).toHaveText(`You ${chance}`);
    await page.getByRole("button", { name: /^Remove / }).click();
    await expect(page.locator(".versus")).toHaveCount(0);
    await page.getByRole("button", { name: /You (won|lost)/ }).first().click();
    await expect(page.locator(".versus")).toHaveCount(1);
    await page.getByRole("button", { name: "Add another deck" }).click();
    await page.getByText("Popular decks around you").click();
    // Whatever is on the list can be added: decks that are there already are left out.
    await page.getByRole("button", { name: /Number \d+$/ }).first().click();
    await expect(page.locator(".versus")).toHaveCount(2);
    for (const text of await page.locator(".versus p").allTextContents()) {
      const [me, them] = [...text.matchAll(/([\d.]+)%/g)].map((m) => Number(m[1]));
      expect(me! + them!).toBeCloseTo(100, 5);
    }
    await expect(page.getByText(/Average over these 2 decks/)).toBeVisible();
    await page.getByRole("button", { name: "Find decks that beat these" }).click();
    await expect(page.locator(".results .deck").first()).toBeVisible();
    await expect(page.locator(".results .deck-facts").first()).toContainText(/Predicted [\d.]+% against these decks \([\d.]+%, [\d.]+%\)/);
    await shot(page, `${width}-tools-5-matchups`);
    await check(page);
    expect(errors).toEqual([]);
  });

test("a deck link opens as a deck, and a wrong text gets a clear answer", async ({ page }) => {
  await open(page);
  await page.goto("/tools");
  await page.getByLabel("Deck link").fill("just some text");
  await page.getByRole("button", { name: "Load" }).click();
  await expect(page.getByText("There is no deck in this text")).toBeVisible();
  const cards = read("meta-decks")[3].cards as number[];
  await page.getByLabel("Deck link").fill(`Look! https://link.clashroyale.com/deck/en?deck=${cards.join(";")}&l=Royals`);
  await page.getByRole("button", { name: "Load" }).click();
  await expect(page.locator(".deck").first().getByRole("link", { name: "Open in Clash Royale" })).toBeVisible();
  const href = (await page.locator(".deck").first().getByRole("link", { name: "Open in Clash Royale" }).getAttribute("href"))!;
  expect(href.split("deck=")[1]!.split(";").map(Number).toSorted()).toEqual(cards.toSorted());
  // No slot stays empty while the player has an Evolution, Hero or Champion for it.
  await expect(page.locator(".deck").first().locator(".tile-forms span")).toHaveCount(3);
  // Still there after a look at another screen and after closing the app.
  await page.goto("/meta");
  await page.goto("/tools");
  await expect(page.locator(".figure").first()).toBeVisible();
});

test("the mode, excluded cards and priorities change the decks, and stay", async ({ page }) => {
  await open(page);
  await page.getByRole("link", { name: "Decks", exact: true }).click();
  await expect(page.getByText("scored against what is played most around you: League 4 (Champion)")).toBeVisible();
  const list = async () => {
    await expect(page.locator(".deck").first()).toBeVisible();
    return page.locator(".deck .tile-name").allTextContents();
  };
  const elixir = async () => {
    const all = await page.locator(".deck").evaluateAll((decks) => decks.map((d) => Number(d.querySelectorAll(".figure-value")[2]!.textContent)));
    return all.reduce((a, b) => a + b, 0) / all.length;
  };
  const before = await list();
  const cost = await elixir();
  await page.getByRole("button", { name: "Trophy Road" }).click();
  await expect(page.getByText("Too little was collected at your own height (7,000 to 8,000 trophies: 300 played decks)")).toBeVisible();
  await page.locator(".deck").first().getByRole("button", { name: "Win rate" }).click();
  await expect(page.locator(".explain").first()).toContainText("the nearest heights with enough battles (7,000 to 9,000 trophies)");
  await shot(page, "height-ladder");
  await check(page);
  await page.getByRole("button", { name: "Ranked" }).click();
  expect(await list()).toEqual(before);

  await page.getByRole("link", { name: "Exclude cards or set priorities" }).click();
  const unwanted = before[0]!;
  await page.getByRole("button", { name: "Exclude a card" }).click();
  await page.getByLabel("Search cards").fill(unwanted);
  await page.getByRole("button", { name: new RegExp(`^Exclude ${unwanted.replaceAll(".", "\\.")},`) }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("group", { name: "Low elixir" }).getByRole("button", { name: "High" }).click();
  await shot(page, "tools-6-preferences");
  await check(page);
  await page.reload();
  await expect(page.getByRole("button", { name: new RegExp(`^Allow ${unwanted.replaceAll(".", "\\.")},`) })).toBeVisible();
  await page.getByRole("link", { name: "Decks", exact: true }).click();
  await expect(page.getByText("Preferences: 1 card excluded, 1 priority set")).toBeVisible();
  expect(await list()).not.toContain(unwanted);
  expect(await elixir()).toBeLessThan(cost);
  await page.getByRole("link", { name: "Chat" }).click();
  await page.getByLabel("Message").fill("build something around Hog");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".messages .deck").first()).toBeVisible();
  if (unwanted !== "Hog Rider") expect(await page.locator(".messages .tile-name").allTextContents()).not.toContain(unwanted);
});

test("tools in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page);
  await page.locator(".deck").first().getByRole("button", { name: "Edit" }).click();
  await expect(page.locator(".swaps li").first()).toBeVisible();
  await shot(page, "dark-tools", false);
  await page.getByRole("button", { name: "Matchups" }).click();
  await page.getByRole("button", { name: /You (won|lost)/ }).first().click();
  await expect(page.locator(".versus")).toBeVisible();
  await shot(page, "dark-matchups", false);
});
