/** Draws the app icons with the installed Chrome. Run: node scripts/build-icons.ts */
import { chromium } from "@playwright/test";

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" style="display:block;width:100vw;height:100vh">
<rect width="100" height="100" fill="#0a1626"/>
<rect x="27" y="20" width="5" height="62" rx="2.5" fill="#eef3f8"/>
<path d="M32 23h22v34H32z" fill="#ffc820"/><path d="M54 23h24l-7 17 7 17H54z" fill="#1b4db1"/>
</svg>`;

const browser = await chromium.launch({ channel: "chrome" });
for (const [file, size] of [["icon-192", 192], ["icon-512", 512], ["apple-icon", 180]] as const) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<body style="margin:0">${svg}</body>`);
  await page.screenshot({ path: `public/${file}.png` });
}
await browser.close();
