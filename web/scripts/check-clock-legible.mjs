// Clock napplet legibility (owner, 2026-12-03: the date and weekday are hard to see): the date line's real colour
// against the real background is at least 7:1 and at least 11px in light and dark at phone, wide and narrow tiles.
// node scripts/check-clock-legible.mjs   (LAVA89_CHROME names Chrome; no build needed: it opens napplets/clock.html)
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const file = fileURLToPath(new URL('../../napplets/clock.html', import.meta.url));
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const lum = ([r, g, b]) => {
  const f = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
const failures = [];
for (const scheme of ['light', 'dark'])
  for (const [w, h] of [
    [390, 780],
    [900, 560],
    [300, 300],
  ]) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, colorScheme: scheme });
    await page.goto(`file://${file}`);
    await page.waitForFunction(() => document.querySelector('#date')?.textContent);
    const m = await page.evaluate(() => {
      const px = (css) => {
        const c = document.createElement('canvas').getContext('2d');
        c.fillStyle = css;
        c.fillRect(0, 0, 1, 1);
        return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3);
      };
      const s = getComputedStyle(document.querySelector('#date'));
      return {
        fg: px(s.color),
        bg: px(getComputedStyle(document.body).backgroundColor),
        size: parseFloat(s.fontSize),
      };
    });
    const r = ratio(m.fg, m.bg);
    console.log(`${scheme} ${w}x${h}: date ${m.size}px ${r.toFixed(2)}:1`);
    if (r < 7 || m.size < 11)
      failures.push(`${scheme} ${w}x${h}: ${r.toFixed(2)}:1 at ${m.size}px`);
    await page.close();
  }
await browser.close();
if (failures.length) {
  console.error(`illegible date: ${failures.join('; ')}`);
  process.exit(1);
}
console.log('ok clock date legibility');
