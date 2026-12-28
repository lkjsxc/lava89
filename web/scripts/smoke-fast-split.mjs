import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const shots = process.env.LAVA89_FAST_SPLIT_SHOTS;
const stored = 'lkjstr:layout:guest';
const tabs = ['docs', 'settings', 'account', 'stats', 'stats~relays', 'home'];
const tile = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
const initial = tile('a', tabs);
const pane = (page, id) => page.locator(`.pane[data-pane="${id}"]`);
const button = (page, id) => pane(page, id).getByTitle('Tile menu', { exact: true });
const newTab = (page) => page.locator('.bar').getByRole('button', { name: 'Commands' });
const tab = (page, id) => page.locator(`.tab[data-view="${id}"]`);
const state = (page) =>
  page.locator('.wm .pane').evaluateAll((panes) =>
    panes.map((p) => ({
      id: p.dataset.pane,
      tabs: [...p.querySelectorAll('.tab')].map((t) => t.dataset.view),
      active: p.querySelector('.tab.active')?.dataset.view,
    })),
  );
async function point(locator, fx = 0.5, fy = 0.5) {
  const box = await locator.boundingBox();
  assert.ok(box, `missing ${locator}`);
  return { x: Math.round(box.x + box.width * fx), y: Math.round(box.y + box.height * fy) };
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mouse = (cdp, type, p, pressed = type !== 'mouseReleased') =>
  cdp.send('Input.dispatchMouseEvent', {
    type,
    ...p,
    buttons: pressed ? 1 : 0,
    button: pressed || type === 'mouseReleased' ? 'left' : 'none',
    clickCount: type === 'mouseMoved' ? 0 : 1,
  });
async function click(cdp, p) {
  await mouse(cdp, 'mousePressed', p);
  await pause(12);
  await mouse(cdp, 'mouseReleased', p);
}
async function drag(cdp, from, to, intermediate = true) {
  await mouse(cdp, 'mousePressed', from);
  await pause(12);
  if (intermediate) await mouse(cdp, 'mouseMoved', to);
  await mouse(cdp, 'mouseReleased', to);
}
async function split(page, cdp, id, view, dir) {
  const source = tab(page, view);
  await source.scrollIntoViewIfNeeded();
  const edge = dir === 'right' ? [0.9, 0.5] : [0.5, 0.9];
  await drag(cdp, await point(source, 0.25), await point(pane(page, id).locator('.body'), ...edge));
}
async function expectSplit(page, before, source, id, view, dir) {
  const after = await state(page);
  const added = after.filter((p) => !before.some((q) => q.id === p.id));
  assert.equal(
    after.length,
    before.length + 1,
    JSON.stringify({ source, id, view, dir, before, after }),
  );
  assert.deepEqual(
    added.map((p) => p.tabs),
    [[view]],
  );
  const order = after.map((p) => p.id);
  const at = order.indexOf(id);
  assert.equal(order.indexOf(added[0].id), at + (dir === 'left' || dir === 'top' ? -1 : 1));
  assert.deepEqual(
    after.filter((p) => p.id !== added[0].id).map(({ id, tabs }) => ({ id, tabs })),
    before.map((p) => ({ id: p.id, tabs: p.tabs.filter((t) => t !== view) })),
  );
  const a = await pane(page, id).boundingBox();
  const b = await pane(page, added[0].id).boundingBox();
  assert.ok(a && b);
  if (dir === 'right') assert.ok(b.x >= a.x + a.width - 1);
  if (dir === 'down' || dir === 'bottom') assert.ok(b.y >= a.y + a.height - 1);
  assert.equal(await page.locator('.layer :is(.ghost,.drop)').count(), 0);
  return after;
}
async function splitBurst(page, cdp) {
  for (const dir of ['right', 'down', 'right']) {
    const before = await state(page);
    const view = before[0].active;
    await split(page, cdp, 'a', view, dir);
    await expectSplit(page, before, 'repeated edge drag', 'a', view, dir);
  }
}
async function edgeBurst(page, cdp, width) {
  const before = await state(page);
  const target = pane(page, 'a').locator('.body');
  await drag(cdp, await point(tab(page, 'settings'), 0.25), await point(target, 0.9, 0.5));
  const after = await expectSplit(page, before, 'tab', 'a', 'settings', 'right');
  await drag(cdp, await point(newTab(page)), await point(target, 0.5, 0.9), false);
  await expectSplit(page, after, 'new', 'a', 'new', 'bottom');
  const beforeResize = await state(page);
  const handle = page.locator('.wm .split.row > .handle').first();
  const from = await point(handle);
  await drag(cdp, from, { x: from.x - Math.round(width / 10), y: from.y });
  assert.ok(Math.abs((await point(handle)).x - from.x) > 5, 'resize did not move handle');
  const afterResize = await state(page);
  assert.deepEqual(afterResize, beforeResize);
  const view = afterResize[0].active;
  await split(page, cdp, 'a', view, 'down');
  await expectSplit(page, afterResize, 'after resize', 'a', view, 'down');
}
// Deliver a foreign layout exactly between mouse input events. The same handler
// consumes cross-tab and layout-store changes, without a live relay.
async function foreignLayout(page, layout) {
  await page.evaluate(
    ({ stored, layout }) => {
      const value = JSON.stringify(layout);
      localStorage.setItem(stored, value);
      window.dispatchEvent(new StorageEvent('storage', { key: stored, newValue: value }));
    },
    { stored, layout },
  );
}
async function newDuringRedraw(page, cdp, width, source = 'bar') {
  if (source === 'menu') await click(cdp, await point(button(page, 'a')));
  const from = await point(
    source === 'menu' ? page.getByRole('menuitem', { name: /^New tab/ }) : newTab(page),
  );
  let to = await point(pane(page, 'a').locator('.body'), 0.9, 0.5);
  await mouse(cdp, 'mousePressed', from);
  await mouse(cdp, 'mouseMoved', to);
  assert.equal(await page.locator('.layer .ghost').count(), 1);
  const changed = { ...initial, tabs: [...tabs, 'docs~2'] };
  await foreignLayout(page, changed);
  const before = await state(page);
  assert.deepEqual(before[0].tabs, changed.tabs);
  to = await point(pane(page, 'a').locator('.body'), 0.9, 0.5);
  await mouse(cdp, 'mouseReleased', to);
  if (shots && source === 'bar') await page.screenshot({ path: join(shots, `${width}.png`) });
  await expectSplit(page, before, 'new during redraw', 'a', 'new', 'right');
}
async function newPressedDuringRedraw(page, cdp) {
  const from = await point(newTab(page));
  await mouse(cdp, 'mousePressed', from);
  const changed = { ...initial, tabs: [...tabs, 'docs~2'] };
  await foreignLayout(page, changed);
  const before = await state(page);
  assert.deepEqual(before[0].tabs, changed.tabs);
  const to = await point(pane(page, 'a').locator('.body'), 0.5, 0.9);
  await mouse(cdp, 'mouseMoved', to);
  await mouse(cdp, 'mouseReleased', to);
  await expectSplit(page, before, 'new pressed during redraw', 'a', 'new', 'bottom');
}
async function tabPressedDuringRedraw(page, cdp) {
  const from = await point(tab(page, 'settings'), 0.25);
  await mouse(cdp, 'mousePressed', from);
  const changed = {
    type: 'split',
    id: 'sync',
    dir: 'row',
    sizes: [0.5, 0.5],
    children: [tile('a', tabs.slice(1)), tile('b', ['docs'])],
  };
  await foreignLayout(page, changed);
  const before = await state(page);
  assert.equal(before[0].active, 'settings');
  const edge = await point(pane(page, 'a').locator('.body'), 0.9, 0.5);
  await mouse(cdp, 'mouseMoved', edge);
  await mouse(cdp, 'mouseReleased', edge);
  await expectSplit(page, before, 'tab pressed during redraw', 'a', 'settings', 'right');
}
async function menuNewDuringRedraw(page, cdp, width) {
  await newDuringRedraw(page, cdp, width, 'menu');
}
async function newDuringKey(page, cdp) {
  const from = await point(newTab(page));
  const to = await point(pane(page, 'a').locator('.body'), 0.9, 0.5);
  await mouse(cdp, 'mousePressed', from);
  await mouse(cdp, 'mouseMoved', to);
  await page.keyboard.press('Alt+Shift+N');
  const before = await state(page);
  assert.ok(before[0].tabs.includes('new'));
  await mouse(cdp, 'mouseReleased', to);
  await expectSplit(page, before, 'new during shortcut', 'a', 'new~2', 'right');
}
async function cancellation(page, cdp) {
  const before = await state(page);
  const from = await point(newTab(page));
  const to = await point(pane(page, 'a').locator('.body'), 0.9, 0.5);
  for (const reason of ['Escape', 'outside']) {
    await mouse(cdp, 'mousePressed', from);
    await mouse(cdp, 'mouseMoved', to);
    assert.equal(await page.locator('.ghost').count(), 1);
    if (reason === 'Escape') await page.keyboard.press('Escape');
    else {
      // The reader carries it back out of the tiles and sees its preview go before letting go.
      await mouse(cdp, 'mouseMoved', from);
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
      assert.equal(await page.locator('.layer .drop:not([hidden])').count(), 0);
    }
    await mouse(cdp, 'mouseReleased', reason === 'Escape' ? to : from);
    assert.deepEqual(await state(page), before);
    assert.equal(await page.locator('.layer :is(.ghost,.drop)').count(), 0);
  }
  const start = await point(tab(page, 'docs'), 0.25);
  await drag(cdp, start, { x: start.x + 2, y: start.y + 1 });
  assert.deepEqual(await state(page), before);
}
const geometry = (page) =>
  page
    .locator('.wm .split > .cell')
    .evaluateAll((cells) =>
      cells.map((c) => ({ dir: c.parentElement.className, grow: c.style.flexGrow })),
    );
const server = spawn(
  process.execPath,
  [
    fileURLToPath(new URL('./serve.ts', import.meta.url)),
    '--port=0',
    '--test-relay=ws://127.0.0.1:1',
  ],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
const exited = once(server, 'exit');
let browser;
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([chunk]) => String(chunk).trim()),
    exited.then(([code]) => {
      throw Error(`server exited ${code}`);
    }),
  ]);
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox'],
  });
  let failures = 0;
  for (const width of [1440, 390])
    for (const check of [
      splitBurst,
      edgeBurst,
      newDuringRedraw,
      newPressedDuringRedraw,
      tabPressedDuringRedraw,
      menuNewDuringRedraw,
      newDuringKey,
      cancellation,
    ]) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        locale: 'en-US',
        serviceWorkers: 'block',
      });
      try {
        await context.route('**/*', (route) =>
          route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
        );
        await context.routeWebSocket('**/*', (socket) => socket.close());
        await context.addInitScript(
          ({ stored, initial }) => {
            if (localStorage.getItem(stored) === null)
              localStorage.setItem(stored, JSON.stringify(initial));
            localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false, accounts: 'none' }));
            localStorage.setItem(
              'lkjstr:settings',
              JSON.stringify({ language: 'en', theme: 'light' }),
            );
          },
          { stored, initial },
        );
        const page = await context.newPage();
        page.setDefaultTimeout(2000);
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(base);
        await button(page, 'a').waitFor();
        assert.deepEqual((await state(page))[0].tabs, tabs);
        const cdp = await context.newCDPSession(page);
        await check(page, cdp, width);
        const after = await state(page);
        const sizes = await geometry(page);
        await page.reload();
        await button(page, 'a').waitFor();
        assert.deepEqual(await state(page), after);
        assert.deepEqual(await geometry(page), sizes);
        assert.deepEqual(errors, []);
        console.log('PASS', width, check.name);
      } catch (error) {
        failures++;
        console.error('FAIL', width, check.name, error);
      } finally {
        await context.close();
      }
    }
  assert.equal(failures, 0);
} finally {
  await browser?.close();
  server.kill();
  await exited;
}
