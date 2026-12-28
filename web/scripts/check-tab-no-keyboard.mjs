import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from 'playwright-core';

const layoutKey = 'lkjstr:layout:guest';
const pane = (tabs) => ({ type: 'pane', id: 'test', tabs, active: tabs[0] });
const filterSelector = '.view.launcher > input';
const filter = (page) => page.locator(filterSelector);
const commands = (page) => page.locator('.bar').getByRole('button', { name: 'Commands' });
const tileMenu = (page) => page.getByTitle('Tile menu', { exact: true });
const newTabItem = (page) => page.getByRole('menuitem', { name: /^New tab/ });
// A phone closes the tab in front at the bar's end; wider, each tab has its own.
const frontClose = (page) =>
  page.locator('.tab.active > .x, .strip > .edge-x').filter({ visible: true });
const press = (locator, touch) => (touch ? locator.tap() : locator.click());
const tapFilter = (page, touch) => press(filter(page), touch);

async function focusState(page, wanted, label) {
  const actual = await page.evaluate(async (selector) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return {
      filter: document.activeElement.matches(selector),
      editable: document.activeElement.matches('input, textarea, select, [contenteditable]'),
      everFocusedFilter: window.focusedLauncher,
    };
  }, filterSelector);
  assert.deepEqual(actual, { filter: wanted, editable: wanted, everFocusedFilter: wanted }, label);
}

async function point(locator, xFraction = 0.5, yFraction = 0.5) {
  const box = await locator.boundingBox();
  assert.ok(box, `missing drag target ${locator}`);
  return {
    x: Math.round(box.x + box.width * xFraction),
    y: Math.round(box.y + box.height * yFraction),
  };
}

async function drag(page, from, to, nativeTouch) {
  if (nativeTouch) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] });
    await page.locator('.layer .drop:visible').waitFor();
    // Let the emulated finger settle at the drop target before lifting it.
    await page.waitForTimeout(300);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y);
    await page.locator('.layer .drop:visible').waitFor();
    await page.mouse.up();
  }
}

const entries = [
  {
    name: 'command field, last row',
    async open(page, touch) {
      await press(commands(page), touch);
      await press(page.getByRole('option', { name: /^See everything/ }), touch);
    },
  },
  {
    name: 'tile menu',
    async open(page, touch) {
      await press(tileMenu(page), touch);
      await press(newTabItem(page), touch);
    },
  },
  {
    name: 'bar drag to split',
    async open(page, _touch, nativeTouch) {
      const to = await point(page.locator('.pane .body'), 0.5, 0.9);
      await drag(page, await point(commands(page)), to, nativeTouch);
      assert.equal(await page.locator('.pane').count(), 2);
    },
  },
  {
    name: 'tile menu drag to strip',
    async open(page, touch, nativeTouch) {
      await press(tileMenu(page), touch);
      const to = await point(page.locator('.tab[data-view="docs"]'), 0.2);
      await drag(page, await point(newTabItem(page)), to, nativeTouch);
      assert.equal(await page.locator('.tab').first().getAttribute('data-view'), 'new');
    },
  },
  {
    name: 'hardware shortcut',
    byKey: true,
    open: (page) => page.keyboard.press('Alt+Shift+N'),
  },
  {
    name: 'return to an existing launcher',
    tabs: ['docs', 'new'],
    open: (page, touch) => press(page.locator('.tab[data-view="new"] > span'), touch),
  },
  {
    name: 'close the last tab',
    open: (page, touch) => press(frontClose(page), touch),
  },
  {
    name: 'close a tab in front of a launcher',
    tabs: ['docs', 'new'],
    open: (page, touch) => press(frontClose(page), touch),
  },
  {
    name: 'close the last tile',
    async open(page, touch) {
      await press(tileMenu(page), touch);
      await press(page.getByRole('menuitem', { name: 'Close tile', exact: true }), touch);
    },
  },
  {
    name: 'empty workspace',
    open: (page, touch) => press(page.locator('lava89-spaces button').nth(2), touch),
  },
  {
    name: 'reset to an empty workspace',
    async open(page, touch) {
      await press(page.locator('lava89-spaces button').nth(2), touch);
      await press(page.getByRole('button', { name: 'lava89', exact: true }), touch);
      await press(page.getByRole('menuitem', { name: 'Settings', exact: true }), touch);
      await page.evaluate(() => {
        window.focusedLauncher = false;
      });
      await press(page.locator('[data-entry="resetLayout"] button'), touch);
    },
  },
  {
    name: 'layout adoption from another browser tab',
    async open(page) {
      const other = await page.context().newPage();
      try {
        await other.goto(page.url());
        await page.bringToFront();
        await other.evaluate(
          ([key, saved]) => localStorage.setItem(key, JSON.stringify(saved)),
          [layoutKey, pane(['new'])],
        );
      } finally {
        await other.close();
      }
    },
  },
  {
    name: 'saved launcher on reload',
    async open(page, touch) {
      await press(plus(page), touch);
      await filter(page).fill('shortcuts');
      await page.waitForFunction(
        (key) => JSON.parse(localStorage.getItem(key))?.active === 'new',
        layoutKey,
      );
      await page.reload();
      assert.equal(await filter(page).inputValue(), 'shortcuts');
    },
  },
];

async function check(browser, base, options, label, touch, nativeTouch = false) {
  for (const { name, tabs = ['docs'], byKey, open } of entries) {
    const context = await browser.newContext({
      ...options,
      locale: 'en-US',
      serviceWorkers: 'block',
    });
    const scenario = `${label} / ${name}`;
    try {
      await context.route('**/*', (route) =>
        route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
      );
      await context.routeWebSocket('**/*', (socket) => socket.close());
      await context.addInitScript(
        ({ key, saved, selector }) => {
          if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(saved));
          window.focusedLauncher = false;
          document.addEventListener('focusin', (event) => {
            if (event.target.matches(selector)) window.focusedLauncher = true;
          });
        },
        { key: layoutKey, saved: pane(tabs), selector: filterSelector },
      );
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.setDefaultTimeout(7000);
      await page.goto(base);
      await page.locator('.view[data-kind="docs"]').waitFor();
      assert.deepEqual(
        await page.evaluate(() => [
          matchMedia('(pointer: coarse)').matches,
          matchMedia('(pointer: fine)').matches,
        ]),
        [touch, !touch],
        scenario,
      );
      await open(page, touch, nativeTouch);
      await filter(page).waitFor();
      await focusState(page, !touch || Boolean(byKey), scenario);

      await tapFilter(page, touch);
      await focusState(page, true, `${scenario} / press the filter`);
      await filter(page).fill('');
      await page.keyboard.type('terms');
      assert.equal(await filter(page).inputValue(), 'terms', scenario);

      if (name === 'bar plus') {
        await page.evaluate(() => {
          window.focusedLauncher = false;
        });
        await press(plus(page), touch);
        // The same launcher is reused. On desktop its field can stay focused throughout.
        if (touch) await focusState(page, false, `${scenario} / reopen with a focused filter`);
        else
          assert.equal(
            await filter(page).evaluate((input) => document.activeElement === input),
            true,
          );
        assert.equal(await page.locator('.tab[data-view^="new"]').count(), 1);
      }
      assert.deepEqual(errors, [], scenario);
    } catch (error) {
      throw new Error(scenario, { cause: error });
    } finally {
      await context.close();
    }
  }
  console.log(
    `ok New tab focus ${label} (${entries.length} entry points and direct filter activation)`,
  );
}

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
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([data]) => String(data).trim()),
    exited.then(([code]) => {
      throw new Error(`tab focus server exited ${code}`);
    }),
  ]);
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const chrome = await chromium.launch({ executablePath: process.env.LAVA89_CHROME });
  try {
    for (const [width, height] of [
      [390, 844],
      [844, 390],
      [820, 1180],
      [1180, 820],
    ]) {
      await check(
        chrome,
        base,
        { viewport: { width, height }, isMobile: true, hasTouch: true },
        `Chromium touch ${width}x${height}`,
        true,
        true,
      );
    }
    await check(
      chrome,
      base,
      { viewport: { width: 1440, height: 900 } },
      'Chromium desktop 1440x900',
      false,
    );
  } finally {
    await chrome.close();
  }
  const safari = await webkit.launch();
  try {
    // Playwright exposes touch taps and mouse drags in WebKit. The emulated primary pointer stays coarse.
    for (const name of ['iPhone 13', 'iPad (gen 7)']) {
      assert.ok(devices[name], `missing WebKit device descriptor ${name}`);
      await check(safari, base, devices[name], `WebKit ${name}`, true);
    }
  } finally {
    await safari.close();
  }
} finally {
  if (server.exitCode === null && server.signalCode === null) server.kill();
  await exited;
}
