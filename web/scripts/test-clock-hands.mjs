// Clock napplet: three distinct hands at a controlled time (10:08:42 Asia/Tokyo), ticking each second,
// readable at phone and wide tiles in both themes. Optional: CLOCK_CAPTURE=dir writes stills.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const file = pathToFileURL(new URL('../../napplets/clock.html', import.meta.url).pathname).href;
const start = new Date('2026-12-02T10:08:42+09:00').getTime();
const shapes = {
  phone: { width: 390, height: 780 },
  wide: { width: 1280, height: 720 },
  small: { width: 300, height: 220 },
};
const out = process.env.CLOCK_CAPTURE;
if (out) mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.LAVA89_CHROME,
  args: ['--no-sandbox'],
});
const angle = (page, id) =>
  page.evaluate((i) => Number(document.getElementById(i).dataset.angle), id);
const matrixDeg = (page, id) =>
  page.evaluate((i) => {
    const m = new DOMMatrix(getComputedStyle(document.getElementById(i)).transform);
    return (Math.atan2(m.b, m.a) * 180) / Math.PI;
  }, id);
try {
  for (const [shape, size] of Object.entries(shapes))
    for (const scheme of ['dark', 'light'])
      for (const reducedMotion of ['no-preference', 'reduce']) {
        const ctx = await browser.newContext({
          viewport: size,
          timezoneId: 'Asia/Tokyo',
          locale: 'en-US',
          colorScheme: scheme,
          reducedMotion,
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.clock.install({ time: start });
        await page.goto(file);
        await page.waitForSelector('#hs');
        const tag = `${shape}-${scheme}-${reducedMotion}`;
        // 10:08:42 -> hour 304, minute 52.2, second 252 degrees.
        assert.equal(await angle(page, 'hh'), 304, tag);
        assert.ok(Math.abs((await angle(page, 'hm')) - 52.2) < 1e-9, tag);
        assert.equal(await angle(page, 'hs'), 252, tag);
        if (reducedMotion === 'reduce') {
          assert.ok(Math.abs((await matrixDeg(page, 'hs')) - (252 - 360)) < 0.01, tag);
          assert.ok(Math.abs((await matrixDeg(page, 'hh')) - (304 - 360)) < 0.01, tag);
        }
        // Distinct lengths and widths, each visible against the dial.
        const geo = await page.evaluate(() => {
          // Hour and minute hands are tapered shapes; the second hand is a stroked line with a short tail.
          const g = (id) => {
            const shape = document.querySelector(`#${id} path`);
            if (shape) {
              const box = shape.getBBox();
              return { len: box.height, w: box.width, c: getComputedStyle(shape).fill };
            }
            const l = document.querySelector(`#${id} line:not(.tail)`),
              cs = getComputedStyle(l);
            return {
              len: Math.hypot(
                l.x2.baseVal.value - l.x1.baseVal.value,
                l.y2.baseVal.value - l.y1.baseVal.value,
              ),
              w: parseFloat(cs.strokeWidth),
              c: cs.stroke,
            };
          };
          const dial = document.querySelector('.dial').getBoundingClientRect();
          return { h: g('hh'), m: g('hm'), s: g('hs'), dial: dial.width };
        });
        assert.ok(geo.h.len < geo.m.len && geo.m.len < geo.s.len + 1, `${tag} lengths`);
        assert.ok(geo.h.w > geo.m.w && geo.m.w > geo.s.w, `${tag} widths`);
        assert.notEqual(geo.s.c, geo.m.c, `${tag} second hand colour differs`);
        assert.ok(
          (geo.s.w / 300) * geo.dial >= 0.9 || shape === 'small',
          `${tag} second hand at least ~1px`,
        );
        // One second later: second hand 258, minute 52.3; at 10:08:59 -> 10:09:00 wraps without spinning back.
        await page.clock.runFor(1000);
        assert.equal(await angle(page, 'hs'), 258, tag);
        assert.ok(Math.abs((await angle(page, 'hm')) - 52.3) < 1e-9, tag);
        await page.clock.runFor(17000);
        assert.equal(await angle(page, 'hs'), 0, `${tag} wrap`);
        assert.ok(Math.abs((await angle(page, 'hm')) - 54) < 1e-9, tag);
        assert.equal(
          await page.evaluate(() => document.getElementById('hs').classList.contains('jump')),
          true,
          `${tag} no reverse spin`,
        );
        assert.deepEqual(errors, [], tag);
        if (out && reducedMotion === 'no-preference') {
          await ctx.close();
          const c2 = await browser.newContext({
            viewport: size,
            timezoneId: 'Asia/Tokyo',
            locale: 'en-US',
            colorScheme: scheme,
          });
          const p2 = await c2.newPage();
          await p2.clock.install({ time: start });
          await p2.goto(file);
          await p2.waitForSelector('#hs');
          await p2.waitForTimeout(500);
          await p2.screenshot({ path: `${out}/clock-${shape}-${scheme}.png` });
          await c2.close();
        } else await ctx.close();
      }
  console.log('ok clock hands');
} finally {
  await browser.close();
}
