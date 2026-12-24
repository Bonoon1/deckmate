import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import type { AxeResults } from "axe-core";

export const shot = (page: Page, name: string, fullPage = true) => page.screenshot({ path: `screenshots/${name}.png`, fullPage });

export async function noSidewaysScroll(page: Page) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(extra).toBeLessThanOrEqual(0);
}

/** The labels on a card tile may never cover each other. */
export async function tilesReadable(page: Page) {
  const bad = await page.locator(".tile:not(.empty-slot)").evaluateAll((tiles) =>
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

export async function touchTargets(page: Page) {
  const small = await page.locator("button:visible, a.button:visible, nav a:visible, summary:visible, input:visible, select:visible, .card-link:visible").evaluateAll((all) =>
    all.flatMap((e) => {
      const r = e.getBoundingClientRect();
      return r.height < 44 || r.width < 44 ? [`${e.textContent} ${r.width}x${r.height}`] : [];
    }),
  );
  expect(small).toEqual([]);
}

/** What this device keeps of the player and the collected data. */
export const stored = (page: Page) =>
  page.evaluate(async () => {
    const kept = await (await caches.open("deckmate-data")).match("/live.json");
    return kept ? kept.text() : "";
  });

const AXE = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
/** Finds problems for people who use a screen reader or need contrast, as far as a program can see them. */
export async function accessible(page: Page, where: string) {
  const found = await page.evaluate(async (source) => {
    const scope = window as unknown as { axe?: { run: (options: object) => Promise<AxeResults> } };
    if (!scope.axe) (0, eval)(source);
    const { violations } = await scope.axe!.run({ runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"], rules: {
      // A card tile is named "Add Baby Dragon, 4 elixir, level 15", which holds every word on it in a better order.
      "label-content-name-mismatch": { enabled: false },
      // This counts a button half under the fixed navigation as too small; touchTargets() asks for 44 px.
      "target-size": { enabled: false },
    } });
    return violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length}x) ${v.nodes.slice(0, 2).map((n) => `${n.html.slice(0, 160)} ${n.any[0]?.message ?? ""}`).join(" | ")}`);
  }, AXE);
  expect.soft(found, where).toEqual([]);
}
