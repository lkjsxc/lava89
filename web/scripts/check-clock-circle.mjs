// Measure the actual signed Clock in its sandbox, using the workspace's real split handles.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const root = resolve(import.meta.dirname, '../..');
const dist = resolve(process.env.LKJSTR_SMOKE_DIST ?? `${root}/dist`);
assert.ok(readdirSync(dist).some((name) => /^engine-[a-f0-9]{16}\.wasm$/.test(name)));
const { clock } = JSON.parse(readFileSync(`${root}/napplets/manifests.json`, 'utf8'));
const captures = process.env.LAVA89_CLOCK_CAPTURES;
if (captures) mkdirSync(captures, { recursive: true });
const server = spawn(process.execPath, ['scripts/serve.ts', `--dist=${dist}`, '--port=0'], {
  cwd: resolve(root, 'web'),
});
const failures = [];
let browser;
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([data]) => String(data).trim()),
    once(server, 'exit').then(([code]) => Promise.reject(Error(`server exited: ${code}`))),
  ]);
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: [
      '--no-sandbox',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  for (const theme of ['light', 'dark']) {
    for (const shape of ['390', '1440', 'tall', 'wide', 'tiny']) {
      const phone = shape === '390';
      const whole = phone || shape === '1440';
      const ctx = await browser.newContext({
        serviceWorkers: 'block',
        locale: 'en-US',
        timezoneId: 'Asia/Tokyo',
        colorScheme: theme,
        viewport: phone ? { width: 390, height: 780 } : { width: 1440, height: 900 },
      });
      try {
        await ctx.addInitScript(
          ({ theme, whole, shape }) => {
            // Seed the workspace page only: the same-origin napplet frame would rewrite the layout under the open Clock.
            if (location.protocol !== 'http:' || window !== window.top) return;
            const tile = (id, tab = 'docs') => ({ type: 'pane', id, tabs: [tab], active: tab });
            const row = shape === 'wide' ? 0.66 : shape === 'tiny' ? 0.15 : 0.19;
            const col = shape === 'tall' ? 0.82 : shape === 'wide' ? 0.34 : 0.24;
            const layout = whole
              ? tile('g')
              : {
                  type: 'split',
                  id: 'r',
                  dir: 'row',
                  sizes: [row, 1 - row],
                  children: [
                    {
                      type: 'split',
                      id: 'c',
                      dir: 'col',
                      sizes: [col, 1 - col],
                      children: [tile('g'), tile('b', 'global')],
                    },
                    tile('e', 'account'),
                  ],
                };
            localStorage.setItem('lkjstr:migration', JSON.stringify('owner-audit-1'));
            localStorage.setItem('lkjstr:layout:guest', JSON.stringify(layout));
            localStorage.setItem('lkjstr:settings', JSON.stringify({ theme, language: 'en' }));
          },
          { theme, whole, shape },
        );
        await ctx.route('**/*', (route) =>
          route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
        );
        await ctx.routeWebSocket('**/*', (socket) => socket.close());
        const page = await ctx.newPage();
        await page.goto(`${base}/open/${clock.reference}`);
        const pane = page.locator('.pane:has(iframe.napplet-frame:visible)');
        const inner = pane
          .frameLocator('iframe.napplet-frame')
          .frameLocator('iframe[sandbox="allow-scripts"]');
        const ring = inner.locator('.instrument');
        await inner
          .locator('#time')
          .filter({ hasText: /^\d\d:\d\d$/ })
          .waitFor({ timeout: 30000 });
        async function measure(name) {
          await ring.waitFor();
          // Layout and the clock's resize listener settle before measuring.
          await ring.evaluate(
            () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
          );
          const m = await ring.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const c = el.parentElement.getBoundingClientRect();
            const t = document.querySelector('#time').getBoundingClientRect();
            const d = document.querySelector('#date');
            return {
              viewport: [innerWidth, innerHeight],
              ring: [r.width, r.height],
              center: [c.width, c.height],
              offset: [
                r.x + r.width / 2 - c.x - c.width / 2,
                r.y + r.height / 2 - c.y - c.height / 2,
              ],
              timeFits:
                t.width > 0 &&
                t.left >= 0 &&
                t.right <= innerWidth &&
                t.top >= 0 &&
                t.bottom <= innerHeight,
              dateVisible: getComputedStyle(d).display !== 'none' && !!d.textContent,
            };
          });
          const tag = `${theme}-${name}`;
          console.log(tag, JSON.stringify(m));
          if (captures) await page.screenshot({ path: resolve(captures, `${tag}.png`) });
          if (
            m.ring[0] <= 0 ||
            Math.abs(m.ring[0] - m.ring[1]) > 1 ||
            m.offset.some((x) => Math.abs(x) > 1) ||
            m.ring.some((x, i) => x > m.center[i] + 1) ||
            !m.timeFits ||
            (m.viewport[1] > 230 && !m.dateVisible)
          )
            failures.push(tag);
          return m;
        }
        if (whole) {
          const m = await measure(shape);
          assert.equal(m.viewport[0], Number(shape));
        } else {
          assert.equal(await pane.getAttribute('data-pane'), 'g');
          const target = shape === 'wide' ? 1000 : shape === 'tiny' ? 230 : 270;
          const handle = await page.locator('.split.row > .handle').first().boundingBox();
          const box = await pane.boundingBox();
          const x = handle.x + handle.width / 2;
          const y = handle.y + handle.height / 2;
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + target - box.width, y, { steps: 5 });
          await page.mouse.up();
          const m = await measure(shape);
          if (shape === 'tall')
            assert.ok(m.viewport[0] < 300 && m.viewport[1] > 600, 'tall narrow pane');
          else if (shape === 'wide')
            assert.ok(m.viewport[0] > 900 && m.viewport[1] < 280, 'short wide pane');
          else assert.ok(m.viewport[0] < 250 && m.viewport[1] < 200, 'tiny pane');
        }
      } finally {
        await ctx.close();
      }
    }
  }
} finally {
  await browser?.close();
  server.kill();
}
assert.deepEqual(
  failures,
  [],
  'Clock surround is not a centered, fitting circle or its readout is clipped',
);
console.log('ok Clock circle in five real workspace shapes, light and dark');
