import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { pressNewTab } from './new-tab.mjs';
import { receivedRelayEvents } from './smoke-channels.mjs';

const widths = [390, 1440];
const themes = ['light', 'dark'];
const capture = process.env.LAVA89_RELAYS_TAB_SHOTS;
const chrome =
  process.env.LAVA89_CHROME ??
  join(process.env.HOME, '.cache/ms-playwright/chromium-1243/chrome-linux64/chrome');
const pane = (id, tabs, active) => ({ type: 'pane', id, tabs, active });
const layouts = {
  'layout:main': {
    type: 'split',
    id: 'root',
    dir: 'col',
    children: [
      pane('kept-tile', ['global', 'relays', 'stats'], 'relays'),
      pane('other-tile', ['docs'], 'docs'),
    ],
    sizes: [0.6, 0.4],
  },
  'layout:main:2': pane('saved-tile', ['docs', 'relays~2', 'settings'], 'relays~2'),
};
const retired = { relays: 'stats~relays', 'relays~2': 'stats~relays~2' };
const view = (page, kind) => page.locator(`.view[data-kind="${kind}"]:visible`);
const stats = (page) => view(page, 'stats');
const table = (page) => stats(page).locator('.relay-stats:visible');
const row = (page) => table(page).locator('tr.stats-toggle');
const menu = (page) => page.getByRole('menu');
const menuItem = (page, name) => menu(page).getByRole('menuitem', { name, exact: true });
const tileMenu = (view) =>
  view
    .locator('xpath=ancestor::*[contains(@class, "pane")][1]')
    .getByTitle('Tile menu', { exact: true });

function titleBar(page) {
  return page.locator('.bar');
}

async function showAll(page) {
  await stats(page).getByText('All relays', { exact: true }).waitFor();
  await row(page).first().waitFor();
}

async function image(page, name, width, theme) {
  if (!capture) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(capture, `${[name, width, theme].join('-')}.png`) });
}

async function context(browser, base, width, theme, seed = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    colorScheme: theme,
    locale: 'en-US',
    isMobile: width === 390,
    hasTouch: width === 390,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  await ctx.route('**/*', (route) =>
    route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
  );
  await ctx.routeWebSocket('**/*', (socket) => socket.close());
  await ctx.addInitScript(
    ({ seed, theme }) => {
      if (window !== window.top || sessionStorage.getItem('relays-tab-fixture')) return;
      sessionStorage.setItem('relays-tab-fixture', '1');
      for (const [key, value] of Object.entries({
        mock: { live: false },
        settings: { language: 'en', theme, showRelayCount: true },
        ...seed,
      }))
        localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
    },
    { seed, theme },
  );
  return ctx;
}

async function fresh(page, base, width, theme) {
  await page.goto(base);
  await pressNewTab(page);
  const titles = view(page, 'new').locator('.ncard > b');
  await titles.getByText('Stats', { exact: true }).waitFor();
  assert.ok(!(await titles.allTextContents()).includes('Relays'));
  if (capture)
    await view(page, 'new').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
  await image(page, 'launcher-after', width, theme);

  await titleBar(page).locator('.brand').click();
  assert.equal(await menuItem(page, 'Relays').count(), 0);
  await menuItem(page, 'Stats').click();
  const homeLink = stats(page).getByRole('button', { name: 'All relays', exact: true });
  await homeLink.waitFor();
  await tileMenu(stats(page)).click();
  assert.equal(await menuItem(page, 'Relays').count(), 0);
  assert.equal(await menuItem(page, 'Edit the list in Settings').count(), 0);
  await page.keyboard.press('Escape');

  await homeLink.click();
  await showAll(page);
  await receivedRelayEvents(stats(page), 'wss://relay.example.jp/').waitFor();
  await tileMenu(stats(page)).click();
  const bulk = menu(page).getByRole('menuitem', { name: /^Open a tab for each of your relays/ });
  await bulk.waitFor();
  await image(page, 'stats-after', width, theme);
  const beforeBulk = await page.locator('.tab[data-view^="relay"]').count();
  const total = Number(/\((\d+)\)$/.exec((await bulk.textContent()) ?? '')?.[1]);
  await bulk.click();
  assert.ok(total > 0);
  assert.equal(await page.locator('.tab[data-view^="relay"]').count(), beforeBulk + total);
  await showAll(page);

  await titleBar(page).getByTitle('All relays', { exact: true }).click();
  await showAll(page);
  assert.equal(await page.locator('.view[data-kind="relays"]').count(), 0);
  await tileMenu(stats(page)).click();
  await menuItem(page, 'Copy link').click();
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    'https://lava89.lkjsxc.com/t/relays',
  );

  const first = row(page).first();
  await first.locator('.c-events').click();
  assert.equal(await first.getAttribute('aria-expanded'), 'true');
  const relay = first.getByTitle('See the notes on this relay', { exact: true });
  const host = await relay.textContent();
  const before = await page.locator('.tab[data-view^="relay"]').count();
  if (width === 390) await relay.tap();
  else await relay.click();
  await view(page, 'relay').locator('.relayhead').waitFor();
  const activeRelay = page.locator('.tab.active[data-view^="relay"]');
  assert.equal(await activeRelay.count(), 1);
  assert.ok((await activeRelay.textContent()).includes(host));
  assert.equal(await page.locator('.tab[data-view^="relay"]').count(), before + 1);
  await tileMenu(view(page, 'relay')).click();
  await menuItem(page, 'All relays').click();
  await showAll(page);
  await tileMenu(stats(page)).click();
  await menuItem(page, 'Edit the list in Settings').click();
  const entry = view(page, 'settings').locator('[data-entry="set.relayList"]');
  await entry.locator('.rhost').first().waitFor();
  assert.ok(
    await entry.evaluate((node) => {
      const outer = node.closest('.view').getBoundingClientRect();
      const inner = node.getBoundingClientRect();
      return inner.top >= outer.top - 24 && inner.top < outer.bottom;
    }),
  );
  await entry.getByRole('button', { name: 'Connection state', exact: true }).click();
  await showAll(page);
}

async function restored(page, base) {
  await page.goto(base);
  const stored = () =>
    page.evaluate(() =>
      ['lkjstr:layout:main', 'lkjstr:layout:main:2'].map((key) =>
        JSON.parse(localStorage.getItem(key)),
      ),
    );
  const upgraded = JSON.parse(JSON.stringify(Object.values(layouts)), (_, value) =>
    typeof value === 'string' ? (retired[value] ?? value) : value,
  );
  await showAll(page);
  assert.deepEqual(await stored(), upgraded);
  const keep = page.locator('[data-pane="kept-tile"] .tab');
  assert.deepEqual(
    await keep.evaluateAll((tabs) => tabs.map((tab) => tab.dataset.view)),
    upgraded[0].children[0].tabs,
  );
  assert.equal(
    await keep.locator('xpath=self::*[contains(@class, "active")]').getAttribute('data-view'),
    retired.relays,
  );
  await page.keyboard.press('Alt+Shift+2');
  await page.locator('[data-pane="saved-tile"] .view[data-kind="stats"]:visible').waitFor();
  await showAll(page);
  await stats(page).locator('[data-f="stats-back"]').click();
  await stats(page).getByRole('button', { name: 'All relays', exact: true }).waitFor();
  await page.reload();
  await stats(page).getByRole('button', { name: 'All relays', exact: true }).waitFor();
  assert.deepEqual(await stored(), upgraded);
}

async function linked(page, base) {
  await page.goto(`${base}/t/relays?page=signer`);
  await showAll(page);
  await page.waitForURL(`${base}/`);
  await page.reload();
  await showAll(page);
  assert.equal(await page.locator('.tab[data-view^="stats"]').count(), 1);
}

const scratch = await mkdtemp('/tmp/lava89-relays-');
process.env.TMPDIR = scratch;
const server = spawn(
  process.execPath,
  [
    new URL('./serve.ts', import.meta.url).pathname,
    '--port=0',
    '--test-relay=ws://127.0.0.1:1',
    ...(process.env.LKJSTR_SMOKE_DIST ? [`--dist=${process.env.LKJSTR_SMOKE_DIST}`] : []),
  ],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
let browser;
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([data]) => data.toString().trim()),
    once(server, 'exit').then(([code]) => {
      throw new Error(`Server exited ${code}`);
    }),
  ]);
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  for (const width of widths) {
    for (const theme of themes) {
      const cases = [
        [fresh, {}],
        [restored, layouts],
        [linked, {}],
      ];
      for (const [run, seed] of cases) {
        const ctx = await context(browser, base, width, theme, seed);
        try {
          const page = await ctx.newPage();
          page.setDefaultTimeout(12000);
          const errors = [];
          page.on('pageerror', (error) => errors.push(error.message));
          await run(page, base, width, theme);
          assert.deepEqual(errors, []);
        } catch (error) {
          throw new Error([width, theme, run.name].join(' '), { cause: error });
        } finally {
          await ctx.close();
        }
      }
    }
  }
  console.log('ok relays tab (390 and 1440, light and dark)');
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
  await rm(scratch, { recursive: true, force: true });
}
