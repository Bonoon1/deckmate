import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const WIDTHS = [375, 430];
const shot = (page: Page, name: string, fullPage = true) => page.screenshot({ path: `screenshots/${name}.png`, fullPage });

async function noSidewaysScroll(page: Page) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(extra).toBeLessThanOrEqual(0);
}

/** The labels on a card tile may never cover each other. */
async function tilesReadable(page: Page) {
  const bad = await page.locator(".tile").evaluateAll((tiles) =>
    tiles.flatMap((tile) => {
      const boxes = [...tile.querySelectorAll(".tile-elixir, .tile-level, .tile-forms span")].map((e) => e.getBoundingClientRect());
      const overlap = boxes.some((a, i) =>
        boxes.slice(i + 1).some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom),
      );
      const name = tile.querySelector(".tile-name")!;
      return overlap || name.scrollWidth > name.clientWidth ? [tile.getAttribute("aria-label")] : [];
    }),
  );
  expect(bad).toEqual([]);
}

async function touchTargets(page: Page) {
  const small = await page.locator("button:visible, a.button:visible, nav a:visible, summary:visible, input:visible").evaluateAll((all) =>
    all.flatMap((e) => {
      const r = e.getBoundingClientRect();
      return r.height < 44 || r.width < 44 ? [`${e.textContent} ${r.width}x${r.height}`] : [];
    }),
  );
  expect(small).toEqual([]);
}

for (const width of WIDTHS)
  test(`tag to decks to chat to saved at ${width}px`, async ({ page }) => {
    const errors: string[] = [];
    let workers = 0;
    page.on("worker", () => workers++);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.setViewportSize({ width, height: 812 });

    await page.goto("/");
    await expect(page.getByText("Sample data", { exact: true })).toBeVisible();
    await page.getByLabel("Player tag").fill("hello");
    await page.getByRole("button", { name: "Look up player" }).click();
    await expect(page.getByText("That is not a player tag")).toBeVisible();
    await shot(page, `${width}-1-tag`);
    await page.getByLabel("Player tag").fill("#2pyoqgr");
    await page.getByRole("button", { name: "Look up player" }).click();
    await expect(page.getByText("#2PY0QGR looks like a real tag")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Sample Player" }).first()).toBeVisible();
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

    await page.getByRole("link", { name: "Chat" }).click();
    await expect(page.getByText("Simple chat: fixed rules, no AI")).toBeVisible();
    await shot(page, `${width}-4-chat-empty`, false);
    const ask = async (text: string) => {
      await page.getByLabel("Message").fill(text);
      await page.getByRole("button", { name: "Send" }).click();
      return page.locator(".messages > li").last();
    };
    const english = await ask("build something around Hog and Tesla");
    await expect(english.getByRole("listitem", { name: /^Hog Rider/ }).first()).toBeVisible();
    await expect(english.getByRole("listitem", { name: /^Tesla/ }).first()).toBeVisible();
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
    await page.locator(".saved-item", { hasText: "messages" }).locator("summary").click();
    await page.getByRole("button", { name: "Open chat" }).click();
    await expect(page.locator(".from-me").first()).toContainText("Hog and Tesla");
    expect(errors).toEqual([]);
  });

test("dark mode and a small visible area", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.getByRole("button", { name: "Use the sample player" }).click();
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
