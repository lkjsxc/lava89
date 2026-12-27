import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from 'playwright-core';
import { touchInput } from './smoke-phone-rail.ts';

const theme = process.env.LAVA89_TAB_SWIPE_THEME ?? 'light';
const shots = process.env.LAVA89_TAB_SWIPE_SHOTS;
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const pane = '.pane[data-pane="swipe"]';
const key = 'lkjstr:layout:guest';
const kinds = ['stats', 'docs', 'account', 'settings', 'emojis'];
const ids = Array.from({ length: 35 }, (_, i) => {
  const kind = kinds[i % kinds.length];
  const copy = Math.floor(i / kinds.length);
  return copy ? `${kind}~${copy + 1}` : kind;
});
const first = { tabs: ids, active: ids[0] };
const selected = { tabs: ids, active: ids[1] };
const dropped = { tabs: [ids[0], ...ids.slice(2), ids[1]], active: ids[1] };

const state = (page) =>
  page.locator(pane).evaluate((el) => ({
    tabs: [...el.querySelectorAll('.tab')].map((tab) => tab.dataset.view),
    active: el.querySelector('.tab.active').dataset.view,
  }));
const ghost = (page) => page.locator('.layer .ghost');
const liftCount = (page) => page.evaluate(() => window.tabGesture.lifts);
const frame = (page) => page.evaluate(() => new Promise(requestAnimationFrame));
const tabPoint = (page, vertical, id) =>
  page.locator(`${pane} .tab[data-view="${id}"]`).evaluate((el, vertical) => {
    const box = el.getBoundingClientRect();
    return {
      x: Math.round(box.x + box.width * 0.28),
      y: Math.round(box.y + box.height * (vertical ? 0.45 : 0.5)),
    };
  }, vertical);

async function port(page, vertical) {
  return page.locator(`${pane} ${vertical ? '.strip' : '.tabrow'}`).evaluate((el, vertical) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return {
      from: vertical ? top : left,
      to: vertical ? bottom : right,
      at: vertical ? el.scrollTop : el.scrollLeft,
      max: vertical ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth,
    };
  }, vertical);
}

async function settled(page, vertical) {
  let previous;
  let quiet = 0;
  for (let i = 0; i < 180; i++) {
    await frame(page);
    const { at } = await port(page, vertical);
    quiet = previous === at ? quiet + 1 : 0;
    if (quiet === 8) return at;
    previous = at;
  }
  assert.fail('native scrolling did not settle');
}

async function swipe(page, send, vertical, direction, nativePan, flick = false) {
  const before = await port(page, vertical);
  const from = await page.locator(pane).evaluate(
    (el, { vertical, direction }) => {
      const clip = el.querySelector(vertical ? '.strip' : '.tabrow').getBoundingClientRect();
      const candidates = [...el.querySelectorAll('.tab:not(.active)')]
        .map((tab) => {
          const r = tab.getBoundingClientRect();
          return { x: Math.round(r.x + r.width * 0.28), y: Math.round(r.y + r.height * 0.5) };
        })
        .filter(({ x, y }) => {
          const hit = document.elementFromPoint(x, y);
          return hit?.closest('.tab:not(.active)') && !hit.closest('.x');
        });
      const share = direction > 0 ? 0.27 : 0.73;
      const goal = vertical ? clip.top + share * clip.height : clip.left + share * clip.width;
      const distance = (p) => Math.abs((vertical ? p.y : p.x) - goal);
      return candidates.sort((a, b) => distance(a) - distance(b))[0];
    },
    { vertical, direction },
  );
  assert.ok(from, 'gesture begins on a visible inactive tab');
  const axis = vertical ? 'y' : 'x';
  const to = {
    ...from,
    [axis]: Math.round(from[axis] + direction * Math.min(220, (before.to - before.from) * 0.45)),
  };
  to[axis] = Math.max(before.from + 8, Math.min(before.to - 8, to[axis]));
  const lifts = await liftCount(page);
  const moves = await page.evaluate(() => window.tabGesture.allowedMoves);
  await send('touchStart', from);
  for (const share of flick ? [1] : [0.2, 0.4, 0.6, 0.8, 1]) {
    await send('touchMove', {
      ...from,
      [axis]: Math.round(from[axis] + share * (to[axis] - from[axis])),
    });
  }
  await send('touchEnd', to);
  assert.equal(await liftCount(page), lifts, 'swipe never lifted a tab');
  assert.deepEqual(await state(page), first, 'swipe preserved order and selection');
  if (nativePan) {
    await expectScroll(page, vertical, before.at, direction);
    await settled(page, vertical);
  } else {
    // The WebKit inspector sends touch directly to the page process, bypassing platform panning.
    assert.ok(await page.evaluate((moves) => window.tabGesture.allowedMoves > moves, moves));
  }
}

function expectScroll(page, vertical, previous, direction) {
  return page.waitForFunction(
    ({ pane, vertical, previous, direction }) => {
      const el = document.querySelector(`${pane} ${vertical ? '.strip' : '.tabrow'}`);
      return direction * (previous - (vertical ? el.scrollTop : el.scrollLeft)) > 8;
    },
    { pane, vertical, previous, direction },
  );
}

async function run(page, send, base, { width, barAt, vertical, engine }) {
  const scene = `${engine}-${width}-${vertical ? 'vertical' : barAt}`;
  const shot = (phase) =>
    shots && page.screenshot({ path: join(shots, `${theme}-${scene}-${phase}.png`) });
  const ready = () =>
    page.locator(vertical && width === 390 ? `${pane}.rail` : pane).waitFor({ state: 'attached' });
  await page.goto(base);
  await ready();
  assert.equal(
    await page.locator('.app').evaluate((el) => el.classList.contains('bar-bottom')),
    width === 390 && barAt === 'bottom',
  );
  assert.ok((await port(page, vertical)).max > 100, 'fixture overflows');
  assert.deepEqual(await state(page), first);
  await shot('before');
  const nativePan = engine === 'chromium';
  await swipe(page, send, vertical, -1, nativePan);
  if (nativePan) await shot('swiped');
  await swipe(page, send, vertical, nativePan ? 1 : -1, nativePan, true);
  assert.equal(
    await page
      .locator(`${pane} .tab`)
      .first()
      .evaluate((el) => getComputedStyle(el).touchAction),
    vertical ? 'pan-y' : 'pan-x',
  );

  await page.reload();
  await ready();
  const tap = await tabPoint(page, vertical, ids[1]);
  await send('touchStart', tap);
  await send('touchEnd', tap);
  assert.deepEqual(await state(page), selected, 'tap selects the pressed tab');

  const at = await port(page, vertical);
  const from = await tabPoint(page, vertical, ids[1]);
  const axis = vertical ? 'y' : 'x';
  const edge = { ...from, [axis]: Math.round(at.to - 4) };
  const inside = { ...from, [axis]: Math.round(from[axis] + 36) };
  await send('touchStart', from);
  assert.equal(await ghost(page).count(), 0, 'touchdown leaves the tab in place');
  await ghost(page).waitFor();
  assert.equal(await page.locator('.layer .drop:visible').count(), 0, 'pickup waits for movement');
  await shot('lifted');
  await send('touchMove', inside);
  await page.locator('.layer .drop.caret:visible').waitFor();
  await frame(page);
  assert.ok(Math.abs((await port(page, vertical)).at - at.at) < 1, 'held finger did not pan');
  assert.ok(
    await page.evaluate(() => window.tabGesture.preventedMoves > 0),
    'live drag canceled touchmove',
  );
  await send('touchMove', edge);
  await page.waitForFunction(
    ({ pane, vertical }) => {
      const el = document.querySelector(`${pane} ${vertical ? '.strip' : '.tabrow'}`);
      return vertical
        ? el.scrollHeight - el.clientHeight - el.scrollTop <= 1
        : el.scrollWidth - el.clientWidth - el.scrollLeft <= 1;
    },
    { pane, vertical },
  );
  // A drop lands where the preview showed, recorded a frame after the edge scroll's last step paints it; a finger
  // lifts later than that, and narrow tabs (marks) leave less than one step of slack.
  await frame(page);
  await frame(page);
  await send('touchEnd', edge);
  assert.deepEqual(await state(page), dropped, 'edge scroll reached the hidden last slot');
  assert.equal(await ghost(page).count(), 0, 'drop cleared the lift');
  await shot('dropped');
  await page.waitForFunction(
    ({ key, id }) => JSON.parse(localStorage.getItem(key))?.tabs.at(-1) === id,
    { key, id: ids[1] },
  );
  await page.reload();
  await ready();
  assert.deepEqual(await state(page), dropped, 'drop survived reload');
  if (!vertical) {
    await page
      .locator(`${pane} .tab.active > .x, ${pane} > .strip > .edge-x`)
      .filter({ visible: true })
      .tap();
    assert.equal((await state(page)).tabs.includes(ids[1]), false, 'close still removes its tab');
  }
  console.log(
    `ok tab swipe ${scene}: ${nativePan ? 'native pan' : 'uncanceled swipe'}, flick, tap, hold, edge drop and reload`,
  );
}

async function withPage(browser, base, scene) {
  const { width, engine, vertical, barAt } = scene;
  const viewport = { width, height: width === 390 ? 844 : 900 };
  const options =
    engine === 'webkit'
      ? devices['iPhone 13']
      : { viewport, hasTouch: true, isMobile: width === 390 };
  const context = await browser.newContext({
    ...options,
    locale: 'en-US',
    serviceWorkers: 'block',
  });
  try {
    await context.route('**/*', (route) =>
      route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
    );
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await context.addInitScript(
      ({ stored, initial, barAt, theme }) => {
        if (!localStorage.getItem(stored)) localStorage.setItem(stored, JSON.stringify(initial));
        localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false, accounts: 'none' }));
        localStorage.setItem('lkjstr:settings', JSON.stringify({ language: 'en', theme, barAt }));
        window.tabGesture = { lifts: 0, preventedMoves: 0, allowedMoves: 0 };
        new MutationObserver((records) => {
          for (const record of records)
            for (const node of record.addedNodes)
              if (node.matches?.('.ghost')) window.tabGesture.lifts++;
        }).observe(document, { subtree: true, childList: true });
        window.addEventListener(
          'touchmove',
          (e) => {
            if (e.defaultPrevented) window.tabGesture.preventedMoves++;
            else window.tabGesture.allowedMoves++;
          },
          { passive: true },
        );
      },
      {
        stored: key,
        initial: { type: 'pane', id: 'swipe', ...first, vtabs: vertical },
        barAt,
        theme,
      },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const input = engine === 'webkit' ? touchInput(page) : await context.newCDPSession(page);
    const send = (type, point) =>
      input.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' && engine === 'chromium' ? [] : [{ ...point, id: 1 }],
      });
    await run(page, send, base, scene);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

const server = spawn(process.execPath, [
  fileURLToPath(new URL('./serve.ts', import.meta.url)),
  '--port=0',
  '--test-relay=ws://127.0.0.1:1',
]);
const exited = once(server, 'exit');
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([chunk]) => String(chunk).trim()),
    exited.then(([code]) => {
      throw new Error(`tab swipe server exited ${code}`);
    }),
  ]);
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  if (shots) await mkdir(shots, { recursive: true });
  for (const engine of ['chromium', 'webkit']) {
    const browser =
      engine === 'chromium'
        ? await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] })
        : await webkit.launch();
    try {
      for (const width of engine === 'chromium' ? [390, 1440] : [390]) {
        for (const [barAt, vertical] of [
          ['top', false],
          ['bottom', false],
          ['top', true],
        ]) {
          if (width === 1440 && barAt === 'bottom') continue;
          await withPage(browser, base, { width, barAt, vertical, engine });
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.kill();
  await exited;
}
