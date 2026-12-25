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
/** A player shows before it is stored, which takes a moment. A test that opens an address right away would lose it. */
export const playerStored = (page: Page) => expect.poll(() => stored(page)).not.toBe("");

/** What WCAG asks for between normal text and what is behind it. */
const CONTRAST = 4.5;

/**
 * Every colour of text against every point of the backdrop, bare and through each kind of glass. Where a text
 * ends up differs per phone and per font, so a check of the texts on one screen can miss a weak spot.
 */
export async function readableAnywhere(page: Page) {
  const weak: string[] = [];
  for (const glass of ["transparent", "var(--glass)", "var(--control)"]) {
    const bare = await page.addStyleTag({ content: `
      .top, main, .nav, .shell::after { display: none !important; }
      .shell::before { content: ""; position: fixed; inset: 0; background: ${glass}; }` });
    const picture = (await page.screenshot({ scale: "css" })).toString("base64");
    await bare.evaluate((e) => (e as Element).remove());
    weak.push(...(await page.evaluate(async ({ picture, glass, least }) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${picture}`)).blob());
      const pen = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      pen.drawImage(image, 0, 0);
      const { data } = pen.getImageData(0, 0, image.width, image.height);
      const light = (rgb: ArrayLike<number>) => {
        const [r, g, b] = [0, 1, 2].map((i) => { const c = rgb[i]! / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      let [darkest, lightest] = [1, 0];
      for (let i = 0; i < data.length; i += 4 * 3) {
        const at = light(data.subarray(i, i + 3));
        darkest = Math.min(darkest, at);
        lightest = Math.max(lightest, at);
      }
      const probe = document.body.appendChild(document.createElement("i"));
      const weak = ["--ink", "--muted", "--win", "--loss"].flatMap((name) => {
        probe.style.color = `var(${name})`;
        const ink = light(getComputedStyle(probe).color.match(/[\d.]+/g)!.map(Number));
        const worst = Math.min(...[darkest, lightest].map((at) => (Math.max(ink, at) + 0.05) / (Math.min(ink, at) + 0.05)));
        return worst < least ? [`${name} on ${glass}: ${worst.toFixed(2)}`] : [];
      });
      probe.remove();
      return weak;
    }, { picture, glass, least: CONTRAST })));
  }
  expect(weak).toEqual([]);
}

/**
 * Whether every text stands out enough from what is really behind it. Panels let the backdrop shine
 * through, and axe cannot see those. So this measures the pixels with the text itself left out, at several
 * places of the page, because the backdrop stays where it is while the text moves over it.
 */
async function readable(page: Page, where: string) {
  const start = await page.evaluate(() => scrollY);
  const places = await page.evaluate((most) => {
    const end = document.documentElement.scrollHeight - innerHeight;
    return [...new Set(Array.from({ length: most }, (_, i) => Math.round(Math.min(end, i * 330))))];
  }, 5);
  const faint = new Set<string>();
  for (const top of places) {
    // Card art loads when it comes into view, and a picture that does not exist makes way for a flag.
    await page.evaluate((y) => scrollTo(0, y), top);
    await page.waitForFunction(() => [...document.images].every((i) => {
      const { top, bottom } = i.getBoundingClientRect();
      return i.complete || !i.checkVisibility() || bottom <= 0 || top >= innerHeight;
    }));
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const texts = await page.evaluate(() => {
      const [head, foot] = [document.querySelector(".top"), document.querySelector(".nav")].map((e) => e?.getBoundingClientRect());
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const found = [];
      /** Whether something that floats over the page, such as a button at the bottom, covers this point of a text. */
      const covered = (parent: Element, x: number, y: number) => {
        for (let e = document.elementFromPoint(x, y); e && !e.contains(parent); e = e.parentElement)
          if (/fixed|sticky/.test(getComputedStyle(e).position)) return true;
        return false;
      };
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement!;
        if (!node.textContent!.trim() || !parent.checkVisibility() || parent.closest(":disabled, .visually-hidden, script, style")) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const bar = parent.closest(".top, .nav");
        for (const { left, right, top, bottom } of range.getClientRects()) {
          if (left < 0 || right > innerWidth || top < 0 || bottom > innerHeight || right - left < 2) continue;
          // What is on its way out under a bar fades on purpose.
          if (!bar && (top < (head?.bottom ?? 0) + 16 || bottom > (foot?.height ? foot.top - 12 : innerHeight))) continue;
          const seen = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
          if (!seen || !(parent.contains(seen) || seen.contains(parent))) continue;
          const { color, fontSize, fontWeight } = getComputedStyle(parent);
          const size = parseFloat(fontSize);
          // A line is higher than its letters, and the corners of a round label lie in the part without any.
          const air = (bottom - top) * 0.16;
          const box = [left + 1, top + air, right - 1, bottom - air] as const;
          // Half of it can be under a floating button. Then it is measured at another place of the page.
          if ([box[0], box[2]].some((x) => [box[1], box[3]].some((y) => covered(parent, x, y)))) continue;
          found.push({ text: node.textContent!.trim().slice(0, 50), color, large: size >= 24 || (size >= 18.66 && +fontWeight >= 700), box });
        }
      }
      return found;
    });
    const bare = await page.addStyleTag({ content: "*, *::placeholder { color: transparent !important; text-decoration-color: transparent !important; } .messages { -webkit-mask: none !important; mask: none !important; }" });
    const picture = (await page.screenshot({ scale: "css" })).toString("base64");
    await bare.evaluate((e) => (e as Element).remove());
    const bad = await page.evaluate(async ({ picture, texts, least }) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${picture}`)).blob());
      const pen = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      const light = (rgb: ArrayLike<number>) => {
        const [r, g, b] = [0, 1, 2].map((i) => { const c = rgb[i]! / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      pen.drawImage(image, 0, 0);
      return texts.flatMap(({ text, color, large, box: [left, top, right, bottom] }) => {
        const ink = light(color.match(/[\d.]+/g)!.map(Number));
        const { data } = pen.getImageData(left!, top!, Math.max(1, right! - left!), Math.max(1, bottom! - top!));
        let worst = 21;
        for (let i = 0; i < data.length; i += 4 * 7) {
          const back = light(data.subarray(i, i + 3));
          worst = Math.min(worst, (Math.max(ink, back) + 0.05) / (Math.min(ink, back) + 0.05));
        }
        return worst < (large ? 3 : least) ? [`"${text}" ${worst.toFixed(2)}`] : [];
      });
    }, { picture, texts, least: CONTRAST });
    for (const one of bad) faint.add(one);
  }
  await page.evaluate((y) => scrollTo(0, y), start);
  expect.soft([...faint], `${where}: text that is hard to read`).toEqual([]);
}

const AXE = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
/** Finds problems for people who use a screen reader or need contrast, as far as a program can see them. */
export async function accessible(page: Page, where: string) {
  await readable(page, where);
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
