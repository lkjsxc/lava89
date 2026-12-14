import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { holdTabOrderReplies, scroller } from './tab-order-fixture.mjs';

const shots = process.env.LAVA89_TAB_ORDER_SHOTS;
const filter = process.env.LAVA89_TAB_ORDER_CASE;
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const pane = '.pane[data-pane="order"]';
const tabSelector = `${pane} .tabrow > .tab`;
const selector = (id) => `${tabSelector}[data-view="${id}"]`;
const short = ['docs', 'stats', 'account'];
const many = ['stats', ...Array.from({ length: 30 }, (_, i) => `docs~${i + 2}`), 'account'];
const layout = (tabs, vertical, active = tabs[0]) => ({
  type: 'pane',
  id: 'order',
  tabs,
  active,
  ...(vertical && { vtabs: true }),
});
const moved = (ids, from, to) => {
  const next = [...ids];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};
const cases = [
  { name: 'back into middle', from: 2, to: 1, over: 1, ratio: 0.25 },
  { name: 'forward into middle', from: 0, to: 1, over: 1, ratio: 0.75 },
  { name: 'first', from: 2, to: 0, over: 0, ratio: 0.25 },
  { name: 'last', from: 0, to: 2, over: 2, ratio: 0.75 },
  { name: 'gap', from: 0, to: 1, over: 1 },
  { name: 'fast', from: 0, to: 2, over: 2, ratio: 0.75 },
  { name: 'outside', from: 0, to: 0 },
  { name: 'tile body', from: 0, to: 0 },
  { name: 'scrolled', from: 13, to: 14, over: 14, ratio: 0.75, overflow: true },
  { name: 'overflow to end', from: 0, to: many.length - 1, overflow: true, edge: 1 },
  { name: 'overflow to start', from: many.length - 1, to: 0, overflow: true, edge: -1 },
  { name: 'open during drag', from: 0, to: 2, over: 2, ratio: 0.75, during: 'open' },
  { name: 'sync during drag', from: 0, to: 2, over: 2, ratio: 0.75, during: 'sync' },
  { name: 'sync after drop', from: 0, to: 2, over: 2, ratio: 0.75, after: 'sync' },
  { name: 'napplet title after drop', from: 0, to: 2, over: 2, ratio: 0.75, after: 'title' },
];

async function tabPoint(page, vertical, id, ratio = 0.25) {
  const box = await page.locator(selector(id)).boundingBox();
  assert.ok(box, `tab geometry for ${id}`);
  return vertical
    ? { x: box.x + box.width * 0.5, y: box.y + box.height * ratio }
    : { x: box.x + box.width * ratio, y: box.y + box.height * 0.5 };
}

const open = (page) => page.keyboard.press('Alt+Shift+N');

const cdpTouch = (cdp, type, p) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ ...p, id: 1 }] : [] });
const mouseUp = (cdp, p) =>
  cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    ...p,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
const order = (page) =>
  page.locator(tabSelector).evaluateAll((tabs) => tabs.map((t) => t.dataset.view));
const stored = (page, key) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)).tabs, key);
const nearEdge = ({ at, max }, dir) => (dir > 0 ? max - at <= 1 : at <= 1);

async function run(context, base, width, vertical, input, test) {
  const mode = test.during === 'sync' || test.after === 'sync' ? 'sync' : test.after;
  const key = `lkjstr:layout:${mode === 'sync' ? 'main' : 'guest'}`;
  const ids = test.overflow ? many : mode === 'title' ? ['napplet', ...short.slice(1)] : short;
  const initial = layout(ids, vertical, test.edge === -1 ? ids.at(-1) : ids[0]);
  const final = moved(ids, test.from, test.to);
  const errors = [];
  if (mode) await context.addInitScript(holdTabOrderReplies, mode);
  await context.addInitScript(
    ({ key, initial, mode }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(initial));
      localStorage.setItem(
        'lkjstr:mock',
        JSON.stringify({
          live: false,
          ...(mode !== 'sync' && { accounts: 'none' }),
        }),
      );
      localStorage.setItem('lkjstr:settings', JSON.stringify({ language: 'en', theme: 'light' }));
      const view = 'lkjstr:view:guest1:napplet';
      if (mode === 'title' && !localStorage.getItem(view))
        localStorage.setItem(view, JSON.stringify({ id: 'clock', title: 'Previous title' }));
    },
    { key, initial, mode },
  );
  const page = await context.newPage();
  const readyPane = page.locator(vertical && width === 390 ? `${pane}.rail` : pane);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(base);
  await readyPane.waitFor({ state: 'attached' });
  if (mode === 'sync') await page.waitForFunction(() => typeof window.deliverLayout === 'function');
  if (mode === 'title') {
    await page.waitForFunction(() => typeof window.deliverNappletTitle === 'function');
    assert.notEqual(await page.locator(selector('napplet')).getAttribute('title'), 'Clock');
  }
  assert.deepEqual(await order(page), ids, 'before drag');
  if (test.overflow && !test.edge) {
    const clip = await scroller(page.locator(pane), vertical, 'reveal', ids[test.from]);
    assert.ok(clip.at > 0 && clip.at < clip.max, 'fixture is already scrolled');
  }
  if (test.edge === -1) await scroller(page.locator(pane), vertical, 'end');
  const start = await tabPoint(page, vertical, ids[test.from]);
  let end =
    test.over === undefined ? null : await tabPoint(page, vertical, ids[test.over], test.ratio);
  let intermediate;
  if (test.name === 'gap') {
    end = await tabPoint(page, vertical, ids[1], 1);
    const next = await tabPoint(page, vertical, ids[2], 0);
    const axis = vertical ? 'y' : 'x';
    assert.ok(next[axis] > end[axis], 'fixture has an actual gap');
    end[axis] = (end[axis] + next[axis]) / 2;
  }
  if (test.name === 'outside' || test.name === 'tile body') {
    const target = test.name === 'outside' ? '.bar' : `${pane} > .body`;
    end = await page.locator(target).evaluate((el) => {
      const b = el.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    });
    intermediate = await tabPoint(page, vertical, ids[2], 0.75);
  }
  if (test.edge) {
    const clip = await scroller(page.locator(pane), vertical);
    assert.ok(clip.max > 0, 'fixture overflows');
    assert.ok(nearEdge(clip, -test.edge), 'fixture starts at the opposite edge');
    end = vertical
      ? { x: start.x, y: test.edge > 0 ? clip.bottom - 4 : clip.top + 4 }
      : { x: test.edge > 0 ? clip.right - 4 : clip.left + 4, y: start.y };
  }
  const cdp = await context.newCDPSession(page);
  const move = (p) =>
    input === 'mouse' ? page.mouse.move(p.x, p.y) : cdpTouch(cdp, 'touchMove', p);
  if (input === 'mouse') {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
  } else {
    await cdpTouch(cdp, 'touchStart', start);
    await page.locator('.layer .ghost').waitFor();
  }
  if (test.name === 'fast') {
    if (input === 'touch') await move(end);
  } else {
    await move(intermediate ?? end);
    await page.locator('.layer .drop.caret:visible').waitFor();
  }
  if (test.during === 'open') await open(page);
  if (test.during === 'sync') {
    await page.evaluate(
      (value) => window.deliverLayout(value),
      layout([...ids, 'settings'], vertical),
    );
    await page.locator(selector('settings')).waitFor({ state: 'attached' });
  }
  if (test.during) {
    await readyPane.waitFor({ state: 'attached' });
    end = await tabPoint(page, vertical, ids[test.over], test.ratio);
    if (input === 'touch') await move(end);
  }
  let reached = true;
  if (test.edge) {
    const deadline = Date.now() + 3000;
    while (
      !nearEdge(await scroller(page.locator(pane), vertical), test.edge) &&
      Date.now() < deadline
    )
      await page.evaluate(() => new Promise(requestAnimationFrame));
    reached = nearEdge(await scroller(page.locator(pane), vertical), test.edge);
    // The drop is what the preview showed, recorded a frame after the edge scroll's last step; narrow tabs (marks)
    // leave less than one step of slack, and a hand lets go later than that.
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
  }
  const shot = (stage) =>
    shots &&
    test.name === 'overflow to end' &&
    input === 'mouse' &&
    page.screenshot({
      path: join(shots, `${width}-${vertical ? 'vertical' : 'horizontal'}-${stage}.png`),
    });
  await shot('held');
  if (intermediate) await move(end);
  // Off every tile the reader sees the preview go before letting go; until then the shown drop would land.
  if (test.name === 'outside')
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
  if (input === 'mouse') await mouseUp(cdp, end);
  else await cdpTouch(cdp, 'touchEnd');
  await shot('drop');
  const check = [];
  const record = async (when, expected) => {
    const actual = await order(page);
    if (JSON.stringify(actual) !== JSON.stringify(expected))
      check.push(`${when} expected ${expected.join(' ')}; got ${actual.join(' ')}`);
    if (test.overflow) {
      const clip = await scroller(page.locator(pane), vertical);
      const tab = await page.locator(`${tabSelector}.active`).boundingBox();
      const visible =
        tab &&
        (vertical
          ? tab.y >= clip.top - 2 && tab.y + tab.height <= clip.bottom + 2
          : tab.x >= clip.left - 2 && tab.x + tab.width <= clip.right + 2);
      if (!visible) check.push(`${when} hid the active tab in the scrolled strip`);
    }
  };
  const added = test.during === 'open' ? ['new'] : test.during === 'sync' ? ['settings'] : [];
  const dropped = [...final, ...added];
  await record('drop', dropped);
  assert.equal(await page.locator('.layer :is(.ghost, .drop)').count(), 0);
  if (test.after === 'sync') {
    // The read began before the gesture; an older conflicting record must not overwrite the dirty local order.
    await page.evaluate(
      (value) => window.deliverLayout(value),
      layout([...ids, 'settings'], vertical),
    );
    await record('sync reply', dropped);
  } else if (test.after === 'title') {
    await page.evaluate(() => window.deliverNappletTitle());
    await page.waitForFunction(
      (sel) => document.querySelector(sel)?.title === 'Clock',
      selector('napplet'),
    );
    await record('title reply', dropped);
  }
  await open(page);
  const updated = added.includes('new') ? dropped : [...dropped, 'new'];
  await record('layout update', updated);
  await page.reload();
  await readyPane.waitFor({ state: 'attached' });
  await record('reload', updated);
  assert.deepEqual(await stored(page, key), await order(page), 'reload used saved order');
  assert.deepEqual(errors, []);
  if (!reached) check.push('held pointer never reached the strip end');
  assert.equal(check.length, 0, check.join('\n'));
}

async function main() {
  const args = [
    fileURLToPath(new URL('./serve.ts', import.meta.url)),
    '--port=0',
    '--test-relay=ws://127.0.0.1:1',
  ];
  const server = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(server, 'exit');
  try {
    const base = await Promise.race([
      once(server.stdout, 'data').then(([chunk]) => String(chunk).trim()),
      exited.then(([code]) => {
        throw new Error(`tab order server exited ${code}`);
      }),
    ]);
    assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
    if (shots) await mkdir(shots, { recursive: true });
    const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
    const failures = [];
    try {
      for (const width of [390, 1440])
        for (const vertical of [false, true])
          for (const input of ['mouse', 'touch'])
            for (const test of cases) {
              const label = `${width} ${vertical ? 'vertical' : 'horizontal'} ${input} ${test.name}`;
              if (filter && !label.includes(filter)) continue;
              const context = await browser.newContext({
                viewport: { width, height: width === 390 ? 844 : 900 },
                isMobile: width === 390,
                hasTouch: input === 'touch',
                locale: 'en-US',
                serviceWorkers: 'block',
              });
              context.setDefaultTimeout(4500);
              try {
                await context.route('**/*', (route) =>
                  route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
                );
                await context.routeWebSocket('**/*', (socket) => socket.close());
                await run(context, base, width, vertical, input, test);
                console.log(`ok ${label}`);
              } catch (error) {
                failures.push(label);
                console.error(`FAIL ${label}: ${error.message}`);
              } finally {
                await context.close();
              }
            }
    } finally {
      await browser.close();
    }
    assert.equal(failures.length, 0, failures.join('\n'));
  } finally {
    server.kill();
    await exited;
  }
}

try {
  await main();
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
