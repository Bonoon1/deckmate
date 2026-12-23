import { expect, type Page } from "@playwright/test";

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
  const small = await page.locator("button:visible, a.button:visible, nav a:visible, summary:visible, input:visible").evaluateAll((all) =>
    all.flatMap((e) => {
      const r = e.getBoundingClientRect();
      return r.height < 44 || r.width < 44 ? [`${e.textContent} ${r.width}x${r.height}`] : [];
    }),
  );
  expect(small).toEqual([]);
}
