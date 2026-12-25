import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { noSidewaysScroll, playerStored, shot, tilesReadable, touchTargets } from "./checks";

const read = (name: string) => JSON.parse(readFileSync(`data/sample/${name}.json`, "utf8"));
/** Answers a look-up with the made-up data, so the site without keys can be tested too. */
async function openPlayer(page: Page) {
  const cards = read("cards");
  const body = {
    fetchedAt: new Date().toISOString(),
    player: read("player"),
    battles: read("battlelog"),
    cards: cards.items ?? cards,
    stats: read("stats"),
  };
  await page.route("**/api/player", (route) => route.fulfill({ json: body }));
  await page.goto("/");
  await page.getByLabel("Player tag").fill("#2PYLQ");
  await page.getByRole("button", { name: "Look up player" }).click();
  await expect(page.getByRole("heading", { name: "Sample Player" }).first()).toBeVisible();
  await playerStored(page);
}

const WIDTHS = [375, 430];
for (const width of WIDTHS)
  test(`tag to decks to chat to saved at ${width}px`, async ({ page }) => {
    const errors: string[] = [];
    let workers = 0;
    page.on("worker", () => workers++);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && !m.location().url.endsWith("/api/player") && errors.push(m.text()));
    await page.setViewportSize({ width, height: 812 });

    await page.goto("/");
    await page.getByLabel("Player tag").fill("hello");
    await page.getByRole("button", { name: "Look up player" }).click();
    await expect(page.getByText("That is not a player tag")).toBeVisible();
    await shot(page, `${width}-1-tag`);
    await page.getByLabel("Player tag").fill("#2pyoqgr");
    await page.getByRole("button", { name: "Look up player" }).click();
    // Without keys a real tag gets a clear answer, never made-up data in its name.
    await expect(page.getByText("Live data is not connected on this site yet")).toBeVisible();
    await openPlayer(page);
    await page.locator(".battles summary").first().click();
    await page.getByRole("button", { name: /Show all \d+ cards/ }).click();
    await shot(page, `${width}-2-player`);
    await noSidewaysScroll(page);
    await touchTargets(page);
    await tilesReadable(page);

    const start = Date.now();
    await page.getByRole("link", { name: "Get decks for these cards" }).click();
    await expect(page.locator(".deck")).toHaveCount(5);
    expect(Date.now() - start).toBeLessThan(3000);
    expect(workers).toBe(1);
    await expect(page.getByText("Experimental", { exact: true })).toHaveCount(2);
    const first = page.locator(".deck").first();
    for (const label of ["Win rate", "Data", "Elixir", "Cycle", "Consistency", "Confidence", "Atk/def", "F2P"]) {
      const before = await first.locator(".explain").textContent();
      await first.getByRole("button", { name: label }).click();
      await expect(first.locator(".explain")).not.toHaveText(before!);
    }
    await expect(first.getByRole("link", { name: "Open in Clash Royale" })).toHaveAttribute(
      "href",
      /^https:\/\/link\.clashroyale\.com\/deck\/en\?deck=(\d{8};){7}\d{8}$/,
    );
    await first.getByRole("button", { name: "Save" }).click();
    await expect(first.getByRole("button", { name: "Saved" })).toBeDisabled();
    await shot(page, `${width}-3-decks`);
    await noSidewaysScroll(page);
    await touchTargets(page);
    await tilesReadable(page);

    await page.getByRole("link", { name: "Meta" }).click();
    await expect(page.getByText("These are counts of real battles")).toBeVisible();
    await page.getByRole("button", { name: "30 days" }).click();
    await page.getByRole("button", { name: "Win rate", exact: true }).click();
    // Every popular deck shows its cards right away; only the figures wait for a tap.
    const decks = page.locator(".deck");
    await expect(page.locator(".deck .tile")).toHaveCount(8 * (await decks.count()));
    await expect(page.locator(".figures")).toHaveCount(0);
    await decks.first().getByText("Figures, save and discuss").click();
    await expect(page.locator(".figures")).toHaveCount(1);
    await tilesReadable(page);
    await shot(page, `${width}-8-meta`);
    await noSidewaysScroll(page);
    await touchTargets(page);

    await page.getByRole("link", { name: "Chat" }).click();
    await expect(page.getByText("Simple chat: fixed rules, no AI")).toBeVisible();
    await shot(page, `${width}-4-chat-empty`, false);
    const ask = async (text: string) => {
      await page.getByLabel("Message").fill(text);
      await page.getByRole("button", { name: "Send" }).click();
      return page.locator(".messages > li").last();
    };
    const english = await ask("build something around Hog and Tesla");
    await expect(english.getByRole("link", { name: /^Hog Rider/ }).first()).toBeVisible();
    await expect(english.getByRole("link", { name: /^Tesla/ }).first()).toBeVisible();
    await expect(english).toContainText("What is weak about it");
    await expect(english).toContainText(/This variant scores higher|no better variant/);
    await shot(page, `${width}-5-chat-answer`, false);
    await english.getByRole("button", { name: "Save idea" }).click();
    const dutch = await ask("bouw iets rond Hog en Tesla");
    await expect(dutch).toContainText("Wat er zwak aan is");
    await expect(dutch).toContainText(/Deze variant scoort hoger|geen betere variant/);
    await expect(await ask("zonder Fireball")).toContainText(/eruit gehaald|zit niet in dit deck/);
    await expect(await ask("cheaper")).toContainText(/Average elixir goes from|no valid cheaper/);
    await shot(page, `${width}-6-chat-follow-up`, false);
    await page.getByRole("button", { name: "Save chat" }).click();
    await noSidewaysScroll(page);
    await touchTargets(page);
    await tilesReadable(page);
    await expect(page.getByLabel("Message")).toBeInViewport();

    await page.getByRole("link", { name: "Saved" }).click();
    await expect(page.locator(".saved-item")).toHaveCount(3);
    await page.locator(".saved-item summary").first().click();
    await shot(page, `${width}-7-saved`);
    await touchTargets(page);
    await noSidewaysScroll(page);
    const deck = page.locator(".saved-item").first();
    await deck.getByRole("button", { name: "Rename" }).click();
    await deck.getByLabel("New name").fill("My favourite");
    await deck.getByRole("button", { name: "Save name" }).click();
    await page.reload();
    await expect(page.getByText("My favourite").first()).toBeVisible();

    const exportClick = page.waitForEvent("download");
    await page.evaluate(() => Object.defineProperty(navigator, "canShare", { value: undefined }));
    await page.getByRole("button", { name: "Export" }).click();
    const file = await (await exportClick).path();
    expect(JSON.parse(readFileSync(file, "utf8")).saved.decks[0].name).toBe("My favourite");
    await deck.getByRole("button", { name: "Delete" }).click();
    await deck.getByRole("button", { name: "Delete" }).click();
    await expect(page.locator(".saved-item")).toHaveCount(2);
    await page.locator('input[type="file"]').setInputFiles({ name: "x.json", mimeType: "application/json", buffer: readFileSync(file) });
    await expect(page.getByText("Items imported: 1.")).toBeVisible();
    await page.locator('input[type="file"]').setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") });
    await expect(page.getByText("This is not a Deckmate export file.")).toBeVisible();
    await page.locator("section", { has: page.getByRole("heading", { name: "Chats" }) }).locator("summary").click();
    await page.getByRole("button", { name: "Open chat" }).click();
    await expect(page.locator(".from-me").first()).toContainText("Hog and Tesla");
    expect(errors).toEqual([]);
  });

test("dark mode and a small visible area", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await openPlayer(page);
  await shot(page, "dark-player", false);
  await page.getByRole("link", { name: "Get decks for these cards" }).click();
  await expect(page.locator(".deck")).toHaveCount(5);
  await shot(page, "dark-decks", false);
  await page.locator(".deck").nth(3).getByRole("button", { name: "Discuss" }).click();
  await expect(page.getByLabel("Message")).toBeVisible();
  await page.getByRole("button", { name: "What is weak about it?" }).click();
  await shot(page, "dark-chat", false);
  // Same height an iPhone keyboard leaves free.
  await page.setViewportSize({ width: 393, height: 380 });
  await expect(page.getByLabel("Message")).toBeInViewport({ ratio: 1 });
  await shot(page, "small-chat", false);
});

test("the chat fills the screen again after sending, also when Safari does not say that the keyboard closed", async ({ page }) => {
  // Safari on iOS 26 keeps the size from while the keyboard was open.
  await page.addInitScript((size) => {
    const view = Object.assign(new EventTarget(), { ...size, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: view });
    const openKeyboard = () => {
      Object.assign(view, { height: 300, offsetTop: 260 });
      view.dispatchEvent(new Event("resize"));
    };
    Object.assign(window, { openKeyboard });
  }, page.viewportSize()!);
  await openPlayer(page);
  await page.getByRole("link", { name: "Chat", exact: true }).click();
  const chat = page.locator(".chat");
  const nav = page.getByRole("navigation", { name: "Main" });
  const full = await chat.boundingBox();
  expect(full).toMatchObject({ y: 0, height: page.viewportSize()!.height });

  const message = page.getByLabel("Message");
  await message.fill("Build something around Hog and Tesla");
  await page.evaluate("openKeyboard()");
  await expect(nav).toBeHidden();
  expect(await chat.boundingBox()).toMatchObject({ y: 260, height: 300 });

  await message.press("Enter");
  await expect(nav).toBeVisible();
  await expect(message).not.toBeFocused();
  expect(await chat.boundingBox()).toEqual(full);
  await expect(page.locator(".messages .deck").first()).toBeVisible();
  // The question that was just asked is at the top, and only the list has moved.
  const gap = async () => (await page.locator(".from-me").last().boundingBox())!.y - (await page.locator(".messages").boundingBox())!.y;
  await expect.poll(gap).toBeLessThan(20);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test("the app can be installed", async ({ page, request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest.display).toBe("standalone");
  for (const icon of [...manifest.icons, { src: "/apple-icon.png" }]) {
    const response = await request.get(icon.src);
    expect(response.headers()["content-type"]).toBe("image/png");
  }
  await page.goto("/");
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", /apple-icon/);
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
});

test.describe("far from the server", () => {
  test.use({ timezoneId: "Asia/Tokyo" });
  test("dates are local and the page loads without errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openPlayer(page);
    await page.goto("/meta");
    const { from } = read("stats").modes.ranked;
    const hour = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo" }).format(new Date(from));
    await expect(page.getByText(/^From [\d,]+ battles/)).toContainText(hour);
    expect(errors).toEqual([]);
  });
});
