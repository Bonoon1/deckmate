import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { accessible, noSidewaysScroll, playerStored, shot, stored, tilesReadable, touchTargets } from "./checks";

test.use({ baseURL: "http://localhost:3101" });

/** A plain picture in the size of a card, so no test needs the real address. */
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="360"><rect width="300" height="360" rx="24" fill="#7a4fd0"/><circle cx="150" cy="170" r="90" fill="#f3b13c"/></svg>`;
const pictures = (page: Page) =>
  page.route("https://api-assets.clashroyale.com/**", (route) => route.fulfill({ contentType: "image/svg+xml", body: PICTURE }));

const lookUp = async (page: Page, tag: string) => {
  await page.getByLabel("Player tag").fill(tag);
  await page.getByRole("button", { name: "Look up player" }).click();
};
const open = async (page: Page) => {
  await page.goto("/");
  await lookUp(page, "#2PYLQ");
  await page.getByLabel("App PIN").fill("e2e-test-pin");
  await page.getByRole("button", { name: "Look up player" }).click();
  await expect(page.getByRole("heading", { name: "Mock Player" }).first()).toBeVisible();
  await playerStored(page);
};

for (const width of [375, 430])
  test(`a live player behind the PIN at ${width}px`, async ({ page }) => {
    await pictures(page);
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/");
    await lookUp(page, "#2PYLQ");
    await page.getByLabel("App PIN").fill("not the pin");
    await shot(page, `${width}-live-1-pin`);
    await page.getByRole("button", { name: "Look up player" }).click();
    await expect(page.getByText("That PIN is not right.")).toBeVisible();
    await page.getByLabel("App PIN").fill("e2e-test-pin");
    await page.getByRole("button", { name: "Look up player" }).click();
    await expect(page.getByRole("heading", { name: "Mock Player" }).first()).toBeVisible();
    await playerStored(page);
    await expect(page.getByText("Not enough data: estimates")).toBeVisible();
    await expect(page.getByText("Sample data", { exact: true })).toHaveCount(0);

    // Pictures are shown as they are: nothing may lie on top of them.
    await expect(page.locator(".tile img").first()).toBeVisible();
    const covered = await page.locator(".tile.with-picture").evaluateAll((tiles) =>
      tiles.filter((t) => {
        const picture = t.querySelector("img")!.getBoundingClientRect();
        return [...t.querySelectorAll(".tile-facts, .tile-name")].some((e) => e.getBoundingClientRect().top < picture.bottom - 1);
      }).length,
    );
    expect(covered).toBe(0);
    await expect(page.getByText("Event,")).toBeVisible();
    await page.locator(".battles summary").nth(1).click();
    await expect(page.getByText("The game does not give one single deck")).toBeVisible();
    await page.locator(".battles summary").nth(2).click();
    await shot(page, `${width}-live-2-player`);
    await tilesReadable(page);
    await touchTargets(page);
    await noSidewaysScroll(page);

    const start = Date.now();
    await page.getByRole("link", { name: "Get decks for these cards" }).click();
    await expect(page.locator(".deck")).toHaveCount(5);
    expect(Date.now() - start).toBeLessThan(3000);
    // A card without a known role may never turn up in a suggested deck.
    await expect(page.getByRole("link", { name: /Brand New Card/ })).toHaveCount(0);
    await page.locator(".deck").first().getByRole("button", { name: "Win rate" }).click();
    await expect(page.locator(".explain").first()).toContainText("early estimate");
    await page.locator(".deck").first().getByRole("button", { name: "Data" }).click();
    await expect(page.locator(".explain").first()).toContainText(/collected games with exactly this deck, of which \d+\.\d% were won/);
    await shot(page, `${width}-live-3-decks`);

    await page.getByRole("link", { name: "Meta" }).click();
    await expect(page.getByText("counts of real battles")).toBeVisible();
    await page.getByRole("button", { name: "Trophy Road" }).click();
    await expect(page.locator(".deck .tile").first()).toBeVisible();
    await expect(page.locator(".deck .tile")).toHaveCount(8 * (await page.locator(".deck").count()));
    await tilesReadable(page);
    await shot(page, `${width}-live-4-meta`);
    await touchTargets(page);
    await noSidewaysScroll(page);

    await page.getByRole("link", { name: "How good are the predictions?", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Not enough data" })).toBeVisible();
    await expect(page.getByText("There are 12,345 now")).toBeVisible();
    await expect(page.getByText("Trial run.")).toBeVisible();
    await expect(page.getByRole("row", { name: "Trained model 56.1% 3,000" })).toBeVisible();
    await shot(page, `${width}-live-8-model`);
    await touchTargets(page);
    await noSidewaysScroll(page);

    await page.getByRole("link", { name: "Chat" }).click();
    await expect(page.getByText("With Gemini AI")).toBeVisible();
    const last = page.locator(".messages > li").last();
    const ask = async (text: string) => {
      await page.getByLabel("Message").fill(text);
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.getByLabel("Message")).toHaveValue("");
      await expect(page.locator(".from-me").last()).toContainText(text);
    };
    await ask("build something around Hog and Tesla");
    await expect(last).toContainText("Hog Rider is the way you win here");
    await expect(last.getByRole("heading", { name: "Gemini's idea" })).toBeVisible();
    await expect(last).toContainText("Worked out by the app");
    await shot(page, `${width}-live-5-chat`, false);
    await noSidewaysScroll(page);
    await touchTargets(page);
    await tilesReadable(page);
    await ask("How do I play against tanks?");
    await expect(last).toContainText("Tesla pulls tanks away");
    // A made-up figure never reaches the screen, and at the limit the fixed rules answer.
    await ask("something wrong with Hog and Tesla");
    await expect(page.getByText("did not match the figures")).toBeVisible();
    await expect(last).toContainText("What is weak about it");
    await expect(page.getByText("99.9%")).toHaveCount(0);
    await ask("bouw iets rond Hog en Tesla, limit");
    await expect(page.getByText("free limit is reached")).toBeVisible();
    await expect(last).toContainText("Wat er zwak aan is");
    await shot(page, `${width}-live-6-chat-limit`, false);

    // Still there after closing, and gone for good after choosing another player.
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Mock Player" }).first()).toBeVisible();
    await playerStored(page);
    await page.getByRole("button", { name: "Change player" }).click();
    await shot(page, `${width}-live-7-change`, false);
    await touchTargets(page);
    // A tap by mistake loses nothing.
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Player tag")).toHaveCount(0);
    await page.getByRole("button", { name: "Change player" }).click();
    // This device stays unlocked.
    await lookUp(page, "#2PYLL");
    await expect(page.getByRole("heading", { name: "Unfinished Deck" }).first()).toBeVisible();
    await expect(page.getByText("This deck has 5 cards. A deck needs exactly 8.")).toBeVisible();
    await expect(page.getByLabel("Player tag")).toHaveCount(0);
    await expect.poll(() => stored(page)).toContain("2PYLL");
    expect((await stored(page)) + (await page.evaluate(() => JSON.stringify(localStorage)))).not.toContain("2PYLQ");
  });

test("your own battles stay on the device after the game drops them", async ({ page }) => {
  await pictures(page);
  // The game first shows the older battles, and later only the newer ones.
  let shown = [6, 12];
  await page.route("**/api/player", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const live = await response.json();
    await route.fulfill({ response, json: { ...live, battles: live.battles.slice(...shown) } });
  });
  await open(page);
  const results = page.locator("section", { has: page.getByRole("heading", { name: "Your results" }) });
  /** Battles in both modes, going by the first figure of each. */
  const counted = async () => {
    let sum = 0;
    for (const mode of ["Ranked", "Trophy Road"]) {
      await results.getByRole("button", { name: mode, exact: true }).click();
      sum += Number(await results.locator("dd").first().textContent());
    }
    return sum;
  };
  const before = await counted();
  expect(before).toBeGreaterThan(3);
  shown = [0, 6];
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect.poll(counted).toBeGreaterThan(before);
  const all = await counted();
  await shot(page, "live-results");
  await accessible(page, "your own results");
  await touchTargets(page);
  await noSidewaysScroll(page);

  await page.reload();
  await expect.poll(counted).toBe(all);
  // Someone else has battles of their own, and coming back brings all of yours.
  shown = [0, 3];
  for (const [tag, name] of [["#2PYLL", "Unfinished Deck"], ["#2PYLQ", "Mock Player"]] as const) {
    await page.getByRole("button", { name: "Change player" }).click();
    await lookUp(page, tag);
    await expect(page.getByRole("heading", { name }).first()).toBeVisible();
    if (tag === "#2PYLL") await expect(results.locator("dd").first()).toHaveText("1");
    else await expect.poll(counted).toBe(all);
  }
  await results.locator(".against button").first().click();
  await expect(results.locator(".against .tile")).toHaveCount(8);
  await results.locator(".against a").first().click();
  await expect(page).toHaveURL(/\/card\?id=\d+&mode=/);
});

test("a trained model is used everywhere, and says how good it is", async ({ page }) => {
  await pictures(page);
  await page.route("**/api/player", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const live = await response.json();
    const sample = JSON.parse(readFileSync("data/sample/model.json", "utf8"));
    // Everything after noon counts as a test, everything before as training.
    const model = { ...sample, sample: false, trainedAt: "2026-12-21T18:00:00Z", trainedTo: "2026-12-21T12:00:00Z", evaluation: live.training.evaluation };
    await route.fulfill({ response, json: { ...live, model, training: { ...live.training, battles: 24000, live: true, reason: "worse-than-live" } } });
  });
  await open(page);
  await expect(page.getByText("Live, tested model")).toBeVisible();
  await expect(page.getByText(/^The favourite won \d+ of the \d+ battles here/)).toBeVisible();
  await expect(page.locator(".battles").getByText(/^Predicted \d+\.\d% to win$/).first()).toBeVisible();
  // Events and duels are not what the model learned from.
  await expect(page.locator(".battles > li").first()).not.toContainText("Predicted");
  await page.getByRole("button", { name: "Show all 12 battles" }).click();
  const old = page.locator(".battles > li").last();
  await old.locator("summary").click();
  await expect(old).toContainText("may have been used to make the predictions");
  await shot(page, "live-model-1-player");
  await touchTargets(page);
  await noSidewaysScroll(page);

  await page.getByRole("link", { name: /How good are the predictions/ }).click();
  await expect(page.getByRole("heading", { name: "A trained model is in use" })).toBeVisible();
  await expect(page.getByText("but this one stays")).toBeVisible();
  await expect(page.getByText("Trial run.")).toHaveCount(0);
  await shot(page, "live-model-2-page");

  await page.getByRole("link", { name: "Decks" }).click();
  await expect(page.locator(".deck").first()).toBeVisible();
  await page.getByRole("button", { name: "Win rate" }).first().click();
  await expect(page.locator(".explain").first()).toContainText("its favourite won 56.1% of the time");
  await expect(page.locator(".explain").first()).toContainText("It does not count your card levels.");
  await expect(page.getByText("only 65% of the lead over 50% counts").first()).toBeVisible();
  await shot(page, "live-model-3-decks");
  // Still a model after closing and opening the app.
  await page.goto("/");
  await expect(page.getByText("Live, tested model")).toBeVisible();
});

test("a card that is far too low in level gets a warning, and is not suggested", async ({ page }) => {
  await pictures(page);
  await page.route("**/api/player", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const live = await response.json();
    // Level 8 in the game, while the rest is at 12 to 15.
    for (const c of live.player.cards) if (c.name === "Fireball") c.level = 8 - (16 - c.maxLevel);
    await route.fulfill({ response, json: live });
  });
  await open(page);
  await expect(page.locator(".deck").first()).toContainText("Fireball (level 8) is far behind your best cards in level");
  await page.locator(".deck").first().screenshot({ path: "screenshots/live-low-level.png" });
  await page.getByRole("link", { name: "Decks", exact: true }).click();
  await expect(page.locator(".deck").first()).toBeVisible();
  await expect(page.locator(".deck").getByRole("link", { name: /^Fireball/ })).toHaveCount(0);
});

test("without a player every screen leads to the tag, also after the old sample player", async ({ page }) => {
  await pictures(page);
  await page.addInitScript(() => {
    if (!localStorage.getItem("deckmate")) localStorage.setItem("deckmate", JSON.stringify({ version: 1, player: "sample" }));
  });
  for (const path of ["/decks", "/meta", "/model", "/chat"]) {
    await page.goto(path);
    await expect(page.getByRole("link", { name: "Enter your player tag" })).toBeVisible();
    await expect(page.locator(".deck, .sample")).toHaveCount(0);
  }
  await page.getByRole("link", { name: "Enter your player tag" }).click();
  await expect(page.getByLabel("Player tag")).toBeInViewport();
  await open(page);
  await expect(page.locator(".deck .tile img").first()).toBeVisible();
});

test("every problem gets its own clear text", async ({ page }) => {
  await pictures(page);
  await open(page);
  await page.getByRole("button", { name: "Change player" }).click();
  for (const [tag, text] of [
    ["#0000", "There is no player with this tag"],
    ["#22222", "refused our key"],
    ["#88888", "API is busy"],
    ["#99999", "down for maintenance"],
  ] as const) {
    await lookUp(page, tag);
    await expect(page.getByText(text)).toBeVisible({ timeout: 10_000 });
  }
  await page.route("**/api/player", (route) => route.abort());
  await lookUp(page, "#2PYLQ");
  await expect(page.getByText("No connection")).toBeVisible();
});

test("a failed refresh keeps the last data, and a missing picture falls back to a flag", async ({ page }) => {
  await page.route("https://api-assets.clashroyale.com/**", (route) => route.abort());
  await open(page);
  await expect(page.locator(".tile .flag").first()).toBeVisible();
  // Pictures inside closed battles are not loaded yet, so only look at the open deck.
  await expect(page.locator(".deck .tile img")).toHaveCount(0);
  await page.route("**/api/player", (route) => route.fulfill({ status: 503, json: { error: "maintenance" } }));
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByText("You still see the data from")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Mock Player" }).first()).toBeVisible();
  await playerStored(page);
});

test("a missing Evolution picture shows the normal picture, still marked Evo", async ({ page }) => {
  await pictures(page);
  await page.route("**/*-evo.png", (route) => route.fulfill({ status: 404 }));
  await open(page);
  const tile = page.locator(".deck .tile", { hasText: "Evo" }).first();
  await expect(tile.locator("img")).toHaveAttribute("src", /\/\d+\.png$/);
  await expect(page.locator(".deck .tile .flag")).toHaveCount(0);
  // Owned, but outside the special slots, so not in play.
  await expect(page.locator(".deck").getByRole("link", { name: /^Cannon/ })).toHaveAccessibleName("Cannon, 3 elixir, level 15");
});

test("live data stays closed without the PIN", async ({ request }) => {
  const locked = await request.post("/api/player", { data: { tag: "#2PYLQ" } });
  expect([locked.status(), await locked.json()]).toEqual([401, { error: "locked" }]);
  const health = await (await request.get("/api/health")).json();
  for (const service of Object.values(health.services)) expect(service).toEqual({ configured: true, works: true });
});
