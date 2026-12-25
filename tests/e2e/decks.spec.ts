import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { accessible, noSidewaysScroll, playerStored, shot, stored, tilesReadable, touchTargets } from "./checks";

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
  /** The 2v2 part of the last training run. */
  duo?: object;
  /** Leaves out the 2v2 battles. */
  noDuo?: boolean;
  cards?: number;
  /** Puts every card of the player on its highest level. */
  maxed?: boolean;
}
/** What the server sends next; a test can change it. */
async function open(page: Page, world: World = {}) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/player", (route) => {
    const player = read("player");
    if (world.maxed) for (const card of player.cards) card.level = card.maxLevel;
    if (world.cards) player.cards = player.cards.slice(0, world.cards);
    const { tag } = route.request().postDataJSON() as { tag: string };
    player.tag = tag;
    if (tag === "#2PYLL") Object.assign(player, { name: "Sample Partner", cards: player.cards.filter((_: unknown, i: number) => i % 6) });
    const stats = { ...read("stats"), sample: false, ...(world.noDuo ? { duo: undefined } : {}) };
    const training = world.duo && { formatVersion: 1, checkedAt: "2026-12-22T05:30:00Z", battles: 24000, needed: 20000, live: true, reason: null, evaluation: null, duo: world.duo };
    return route.fulfill({ json: { fetchedAt: new Date().toISOString(), player, battles: read("battlelog"), cards: read("cards").items, stats, training, ...(world.model ? { model: world.model } : {}) } });
  });
  await page.goto("/");
  await page.getByLabel("Player tag").fill("#2PYLQ");
  await page.getByRole("button", { name: "Look up player" }).click();
  await expect(page.getByRole("heading", { name: "Sample Player" }).first()).toBeVisible();
  await playerStored(page);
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

test("a model that knows each mode and what a level does per card", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const plain = model(0.485);
  const ids = (read("cards").items as { id: number }[]).map((c) => c.id);
  const levels = { ...plain.evaluation.levels, cards: { used: true, returned: 0.97, error: 0.09 } };
  const everyDeck = Object.values(read("stats").modes as Record<string, { decks: { cards: number[] }[] }>).flatMap((m) => m.decks);
  const copied = Object.fromEntries(everyDeck.map((d) => [d.cards.toSorted((a, b) => a - b).join(), -0.28]));
  const errors = await open(page, {
    model: {
      ...plain,
      members: plain.members.map((m: object) => ({ ...m, ranked: { cards: { 26000000: 0.4 }, forms: {}, unusual: -0.2 } })),
      modes: { ranked: { scale: 0.7, level: 0.5 }, ladder: { scale: 1, level: 0, decks: copied } },
      // Spells gain nothing here, and everything else does.
      cardLevels: Object.fromEntries(ids.map((id, i) => [id, Math.floor(id / 1e6) === 28 ? -0.02 : 0.05 + i / 2000])),
      evaluation: { ...plain.evaluation, levels, withLevels: { accuracy: 0.6, logLoss: 0.66, modes: { ranked: part, ladder: part } } },
    },
  });
  await expect(page.getByText("Predictions count the card levels of both players, but not how well they play.")).toBeVisible();
  await page.goto("/decks");
  const rate = () => page.locator(".deck .figure-value").first().textContent();
  await expect(page.locator(".deck").first()).toBeVisible();
  const ranked = await rate();
  await page.getByRole("button", { name: "Trophy Road" }).click();
  await expect.poll(rate).not.toBe(ranked);
  await page.getByRole("button", { name: "Win rate" }).first().click();
  await expect(page.locator(".explain").first()).toContainText(/It counts your card levels, compared with \d+\.\d, the average level of the decks you play\..* At equal levels it is \d+\.\d%\./);
  await expect(page.locator(".explain").first()).toContainText("The people who play exactly this deck on Trophy Road now win about 7 points less than their cards promise");
  await expect(page.getByText(/^Your card levels (add|take off) \d+\.\d points\. At equal levels this deck is at \d+\.\d%\.$/).first()).toBeVisible();
  await shot(page, "decks-own-levels");
  await check(page);
  await tab(page, "Upgrades").click();
  await expect(page.getByText("A level is worth more on some cards than on others.")).toBeVisible();
  const more = page.getByRole("button", { name: /Show all/ });
  if (await more.count()) await more.click();
  await expect(page.locator(".upgrades li").first()).toContainText(/\+\d\.\d/);
  await expect(page.locator(".upgrades li").last()).toContainText("No clear gain");
  await shot(page, "upgrades-per-card");
  await check(page);
  await page.goto("/model");
  await expect(page.getByRole("row", { name: "The same, knowing both players' card levels 60.0% 3,000" })).toBeVisible();
  await expect(page.getByText(/often the better one\. A level counts more on some cards than on others, .* It counts most on .*, and least on /)).toBeVisible();
  await shot(page, "model-per-card");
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
    await expect((await ask(page, "maak een deck af met Hog Rider en Musketeer")).getByRole("link", { name: /^Hog Rider/ }).first()).toBeVisible();
    await shot(page, `${width}-chat-tools-3`, false);
    await check(page);

    // A wish in the chat counts on every screen.
    await expect(await ask(page, "Never use Hog Rider")).toContainText("out of every deck from now on");
    await ask(page, "set cycle priority to high");
    await page.getByRole("link", { name: "Decks", exact: true }).click();
    await expect(page.getByText("Preferences: 1 card excluded, 1 priority set")).toBeVisible();
    await expect(page.locator(".deck").first()).toBeVisible();
    await expect(page.locator(".deck").getByRole("link", { name: /^Hog Rider/ })).toHaveCount(0);
    await page.getByRole("link", { name: "Chat" }).click();
    await expect(await ask(page, "Hog Rider mag weer")).toContainText("weer gebruiken");
    await page.getByRole("link", { name: "Tools" }).click();
    await page.getByRole("button", { name: "Preferences" }).click();
    await expect(page.getByRole("button", { name: /^Allow / })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

for (const width of [375, 430])
  test(`more decks to choose from at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const errors = await open(page, { model: model(0.485) });
    await page.getByRole("link", { name: "Decks", exact: true }).click();
    const decks = page.locator(".deck");
    const names = () => decks.evaluateAll((all) => all.map((d) => [...d.querySelectorAll(".tile-name")].map((t) => t.textContent).sort().join()));
    const make = page.getByRole("button", { name: "Make 3 new decks" });
    await expect(page.getByRole("heading", { name: "More decks to choose from" })).toBeVisible();
    const first = await decks.count();
    // The next known decks, for as long as there are any.
    const known = page.getByRole("button", { name: /^Show \d+ more known/ });
    const left = Number((await known.innerText()).match(/(\d+) left/)![1]);
    await known.click();
    await expect(decks).toHaveCount(first + Math.min(10, left));
    await expect(decks.nth(first).locator(".deck-facts")).toContainText(/Win rate \d+\.\d%, \d\.\d elixir, [\d,]+ games/);
    // New ones, and different new ones when asked again.
    const before = await decks.count();
    await make.click();
    await expect(decks).toHaveCount(before + 3);
    await expect(decks.last()).toContainText("Experimental");
    await expect(decks.last().locator(".deck-facts")).toContainText("made by the app");
    await make.click();
    await expect(decks).toHaveCount(before + 6);
    const all = await names();
    expect(new Set(all).size).toBe(all.length);
    await check(page);
    await accessible(page, "more decks");
    await shot(page, `${width}-more-decks`);
    // Everything that can be done with a deck is one tap away.
    await decks.last().getByText("Figures, save and discuss").click();
    await expect(decks.last()).toContainText("the win rate is already lowered");
    await decks.last().getByRole("button", { name: "Save" }).click();
    await expect(decks.last().getByRole("button", { name: "Saved" })).toBeVisible();
    // The list is still there after a look somewhere else.
    await page.getByRole("link", { name: "Saved", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Saved" }).first()).toBeVisible();
    await page.getByRole("link", { name: "Decks", exact: true }).click();
    await expect(decks).toHaveCount(before + 6);
    expect(await names()).toEqual(all);
    // Popular only: nothing the app made.
    await page.getByRole("button", { name: "Popular only" }).click();
    await expect(page.getByRole("heading", { name: "More decks to choose from" })).toBeVisible();
    await expect(make).toHaveCount(0);
    await expect(page.getByText("Experimental", { exact: true })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

test("only popular decks, wherever the app makes decks", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const errors = await open(page, { model: model(0.485) });
  const kind = (name: string) => page.getByRole("group", { name: "Which decks" }).getByRole("button", { name });
  const ownDecks = page.locator(".deck").filter({ hasText: "Experimental" });
  await page.getByRole("link", { name: "Decks", exact: true }).click();
  await expect(ownDecks.first()).toBeVisible();
  await kind("Popular only").click();
  await expect(page.getByText("The popular decks that fit your cards best")).toBeVisible();
  await expect(page.locator(".deck").first()).toBeVisible();
  await expect(ownDecks).toHaveCount(0);
  await check(page);
  await accessible(page, "only popular decks");
  await shot(page, "decks-popular");

  await tab(page, "Clan War").click();
  await expect(kind("Popular only")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".deck").first()).toBeVisible();
  await expect(ownDecks).toHaveCount(0);
  const cards = await page.locator(".deck .tile-name").allTextContents();
  expect(new Set(cards).size).toBe(cards.length);
  // The sample has too few popular decks for a war, so the app has to say so.
  await expect(page.getByText("You can make only 3 popular decks without a shared card, and a Clan War needs 4.")).toBeVisible();
  await check(page);
  await shot(page, "war-popular");

  // It is the same choice everywhere, and it stays after a reload.
  await page.reload();
  await page.getByRole("link", { name: "Tools" }).click();
  await page.getByRole("button", { name: "Preferences" }).click();
  await expect(kind("Popular only")).toHaveAttribute("aria-pressed", "true");
  await check(page);
  await accessible(page, "only popular decks");
  await page.getByRole("link", { name: "Chat" }).click();
  await expect(await ask(page, "build a deck with Hog Rider")).toContainText("This popular deck fits best");
  await expect(await ask(page, "use all decks")).toContainText("I use all decks again");
  await expect(await ask(page, "build a deck with Hog Rider")).toContainText("Here is your idea worked out");
  await page.getByRole("link", { name: "Decks", exact: true }).click();
  await tab(page, "For you").click();
  await expect(kind("All decks")).toHaveAttribute("aria-pressed", "true");
  await expect(ownDecks.first()).toBeVisible();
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
  await expect.poll(() => stored(page)).toContain("trained-2026-12-23");
  await page.getByRole("link", { name: "Saved" }).click();
  await idea.locator("summary").first().click();
  await expect(page.getByRole("heading", { name: "With the newest model" })).toBeVisible();
  await expect(idea).toContainText(new RegExp(`${title}: [\\d.]+%, was [\\d.]+% toen je het bewaarde`));
  await expect(page.getByRole("heading", { name: "The answer you saved" })).toBeVisible();
  await shot(page, "saved-idea-renewed");
  await check(page);
  expect(errors).toEqual([]);
});

test("a saved idea says so when the levels changed since", async ({ page }) => {
  const world: World = { model: model(0.485) };
  const errors = await open(page, world);
  // In Ranked levels only count once the usual level in the league is known, which the sample does not have.
  await page.getByRole("link", { name: "Decks", exact: true }).click();
  await page.getByRole("button", { name: "Trophy Road" }).click();
  await page.getByRole("link", { name: "Chat" }).click();
  const answer = await ask(page, "bouw iets rond Hog en Tesla");
  await answer.getByRole("button", { name: "Save idea" }).click();
  const idea = page.locator(".saved-item").first();
  const show = async () => {
    await page.getByRole("link", { name: "Saved" }).click();
    await idea.locator("summary").first().click();
    await expect(idea.locator(".deck").first()).toBeVisible();
  };
  await show();
  const note = page.getByText("Figures under a deck count the levels you have now.");
  await expect(note).toHaveCount(0);
  world.maxed = true;
  await page.goto("/");
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByRole("button", { name: "Refresh" })).toBeEnabled();
  await show();
  await expect(note).toBeVisible();
  await expect(page.getByText("With the newest model")).toHaveCount(0);
  await check(page);
  expect(errors).toEqual([]);
});

const check2v2 = {
  battles: 3331, accuracy: 0.557, correction: { used: false, games: 1781, gain: 0.0032, error: 0.0011 }, needed: 10000,
  rules: [{ rule: "win-condition", effect: 0.197, error: 0.09, confirmed: false }, { rule: "shared-cards", effect: 0.081, error: 0.056, confirmed: false }],
};
async function addPartner(page: Page) {
  await page.getByRole("link", { name: "Decks", exact: true }).click();
  await tab(page, "2v2").click();
  await page.getByLabel("Partner's player tag").fill("#2PYLL");
  await page.getByRole("button", { name: "Look up player" }).click();
  await expect(page.getByRole("heading", { name: "You play with Sample Partner" })).toBeVisible();
}

for (const width of [375, 430])
  test(`2v2 with a partner at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const errors = await open(page, { model: model(0.485), duo: check2v2 });
    await page.getByRole("link", { name: "Decks", exact: true }).click();
    await tab(page, "2v2").click();
    await expect(page.getByText("Who do you play 2v2 with?")).toBeVisible();
    await accessible(page, "2v2 without a partner");
    await shot(page, `${width}-2v2-start`);
    // The same form as for a player, with the same messages.
    await page.getByLabel("Partner's player tag").fill("nonsense");
    await page.getByRole("button", { name: "Look up player" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "not a player tag" })).toBeVisible();
    await page.getByLabel("Partner's player tag").fill("#2PYLQ");
    await page.getByRole("button", { name: "Look up player" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "That is your own tag." })).toBeVisible();
    await addPartner(page);

    const teams = page.locator(".team");
    await expect(teams).toHaveCount(2);
    const best = teams.first();
    await expect(best.locator(".tile")).toHaveCount(16);
    await expect(best).toContainText(/\d\d\.\d% predicted win rate together/);
    await expect(best.getByRole("heading", { name: /^You: / })).toBeVisible();
    await expect(best.getByRole("heading", { name: /^Sample Partner: / })).toBeVisible();
    await expect(page.getByText("In 3,331 collected 2v2 battles the favourite team won 55.7%")).toBeVisible();
    // Every card has the same level here, so no level is shown.
    await expect(best.locator(".tile-level")).toHaveCount(0);
    await check(page);
    await accessible(page, "2v2 teams");
    await shot(page, `${width}-2v2`);

    // Hold on to the own deck and look for another one next to it.
    const own = await best.locator(".team-deck").first().locator(".tile-name").allTextContents();
    await best.getByRole("button", { name: "Keep this deck" }).first().click();
    await expect(page.getByRole("button", { name: "Keep mine" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("You keep")).toBeVisible();
    await expect(teams.first().locator(".team-deck").first().locator(".tile-name")).toHaveText(own);
    await page.getByRole("button", { name: "Keep theirs" }).click();
    await expect(page.getByText("Which deck does Sample Partner keep?")).toBeVisible();
    await page.getByRole("button", { name: /Their current deck/ }).click();
    await expect(page.getByText("Sample Partner keeps")).toBeVisible();
    await expect(teams.first()).toBeVisible();
    await shot(page, `${width}-2v2-keep`);
    await check(page);

    await teams.first().getByRole("button", { name: "Save team" }).click();
    await expect(teams.first().getByRole("button", { name: "Team saved" })).toBeDisabled();
    const rate = await teams.first().locator(".team-rate strong").textContent();
    // Everything is still there after a reload, and the partner is not in what is saved.
    await page.reload();
    await expect(page.getByRole("heading", { name: "You play with Sample Partner" })).toBeVisible();
    await page.getByRole("link", { name: "Saved", exact: true }).click();
    const item = page.locator(".saved-item");
    await item.locator("summary").click();
    await expect(item.locator(".team-rate strong")).toHaveText(rate!);
    await accessible(page, "a saved team");
    await shot(page, `${width}-2v2-saved`);
    await check(page);
    expect(await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem("deckmate")!).saved))).not.toMatch(/Partner|2PYLL/);

    await page.goto("/model");
    await expect(page.getByRole("heading", { name: "In 2v2" })).toBeVisible();
    await expect(page.getByRole("row", { name: /A win condition in both decks \+4\.9/ })).toBeVisible();
    await shot(page, `${width}-model-2v2`);
    await check(page);

    await page.goto("/decks");
    await page.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByLabel("Partner's player tag")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("deckmate"))).not.toContain("Sample Partner");
    expect(errors).toEqual([]);
  });

test("2v2 gets the newest 2v2 battles along with the partner", async ({ page }) => {
  const world: World = { model: model(null), noDuo: true };
  await open(page, world);
  await addPartner(page);
  const missing = page.getByText("This device has no recent 2v2 battles to score a team against.");
  await expect(missing).toBeVisible();
  await expect(page.locator(".team")).toHaveCount(0);
  // The battles are collected; a refresh right here is enough, and the player stays who it was.
  world.noDuo = false;
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.locator(".team")).toHaveCount(2);
  await page.getByRole("link", { name: "Player", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sample Player" }).first()).toBeVisible();
  await playerStored(page);
  // They are still there after closing the app.
  await page.goto("/decks");
  await expect(page.locator(".team")).toHaveCount(2);
});

test("2v2 looks for missing 2v2 battles by itself", async ({ page }) => {
  const world: World = { model: model(null), noDuo: true };
  await open(page, world);
  await addPartner(page);
  world.noDuo = false;
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("deckmate")!);
    state.partner.fetchedAt = new Date(Date.now() - 20 * 60_000).toISOString();
    localStorage.setItem("deckmate", JSON.stringify(state));
  });
  await page.reload();
  await expect(page.locator(".team")).toHaveCount(2);
});
