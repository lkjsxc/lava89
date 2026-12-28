// A release commits the drop target or divider position on screen when the pointer comes up. A finger
// lifting (or a mouse moving in the release frame) can report a point a few pixels back across the boundary
// it just crossed: back in the source tile or on a divider. That unseen point must not undo the move.
// The browser can also take the capture, the window's focus or the release itself away while the button is down
// (owner Post 435328): the change on screen still lands. A run of quick changes stays, on screen and as saved.
// node scripts/smoke-drop-release.mjs [--only=TEXT]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const stored = 'lkjstr:layout:guest';
const tile = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
const initial = {
  type: 'split',
  id: 's',
  dir: 'row',
  sizes: [0.5, 0.5],
  children: [tile('a', ['docs', 'settings', 'account']), tile('b', ['stats', 'home'])],
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const frames = (page, n) =>
  page.evaluate(
    (n) =>
      new Promise((done) => {
        const step = (left) => (left ? requestAnimationFrame(() => step(left - 1)) : done());
        step(n);
      }),
    n,
  );
const state = (page) =>
  page
    .locator('.wm .pane')
    .evaluateAll((panes) =>
      panes.map((p) => [...p.querySelectorAll('.tab')].map((t) => t.dataset.view)),
    );
const box = async (page, selector) => {
  const b = await page.locator(selector).first().boundingBox();
  assert.ok(b, `missing ${selector}`);
  return b;
};
const at = (b, fx, fy) => ({ x: b.x + b.width * fx, y: b.y + b.height * fy });

function input(cdp, kind) {
  if (kind === 'touch') {
    const touch = (type, p) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: p ? [{ x: p.x, y: p.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] : [],
      });
    return {
      down: async (p) => (await touch('touchStart', p), await pause(500)),
      move: (p) => touch('touchMove', p),
      up: () => touch('touchEnd'),
    };
  }
  const mouse = (type, p) =>
    cdp.send('Input.dispatchMouseEvent', {
      type,
      ...p,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: type === 'mouseMoved' ? 0 : 1,
    });
  let last;
  return {
    down: (p) => ((last = p), mouse('mousePressed', p)),
    move: (p) => ((last = p), mouse('mouseMoved', p)),
    up: () => mouse('mouseReleased', last),
  };
}

/** Walks in realistic frame-sized steps, lets the end point show for two frames, then sends `slip`
 * and the release together while the page is busy, so no frame can show the slipped point. */
async function gesture(page, io, from, to, slip, upset) {
  await io.down(from);
  for (let i = 1; i <= 12; i++) {
    await io.move({
      x: from.x + ((to.x - from.x) * i) / 12,
      y: from.y + ((to.y - from.y) * i) / 12,
    });
    await pause(16);
  }
  await frames(page, 2);
  await page.evaluate(() =>
    setTimeout(() => {
      const t = performance.now();
      while (performance.now() - t < 120);
    }),
  );
  await pause(20);
  if (upset) await page.evaluate(upset);
  await Promise.all([slip ? io.move(slip) : undefined, io.up()]);
  await pause(250);
}

// Each case: the tab, where its preview settles, where the release slips to (under SLIP_PX unless `far`), and the result.
const drops = [
  {
    name: 'edge of own tile, slip back to its middle',
    run: async (page) => {
      const body = await box(page, '.pane[data-pane="a"] .body');
      const edge = body.x + body.width * 0.75;
      return ['settings', { x: edge + 5, y: body.y + 200 }, { x: edge - 5, y: body.y + 200 }];
    },
    want: [['docs', 'account'], ['settings'], ['stats', 'home']],
  },
  {
    name: 'into the next tile, slip onto the divider',
    run: async (page) => {
      const body = await box(page, '.pane[data-pane="b"] .body');
      const handle = await box(page, '.wm .split.row > .handle');
      return [
        'settings',
        { x: body.x + 4, y: body.y + 200 },
        { x: handle.x + handle.width / 2, y: body.y + 200 },
      ];
    },
    want: [['docs', 'account'], ['settings'], ['stats', 'home']],
  },
  {
    name: 'into the next tab strip, slip back into the source strip',
    run: async (page) => {
      const strip = await box(page, '.pane[data-pane="b"] .strip');
      const source = await box(page, '.pane[data-pane="a"] .strip');
      const y = strip.y + strip.height / 2;
      return ['settings', { x: strip.x + 3, y }, { x: source.x + source.width - 2, y }];
    },
    want: [
      ['docs', 'account'],
      ['settings', 'stats', 'home'],
    ],
  },
  // Real browsers flush the last pointermove right before pointerup, without a frame between them: the move
  // that crosses into a target can come in the release frame. It must not commit the frame before it, which
  // showed the source tile or the divider.
  {
    name: 'middle of own tile, cross into its edge in the release frame',
    run: async (page) => {
      const body = await box(page, '.pane[data-pane="a"] .body');
      const edge = body.x + body.width * 0.75;
      const y = body.y + body.height / 2;
      return ['settings', { x: edge - 5, y }, { x: edge + 5, y }];
    },
    want: [['docs', 'account'], ['settings'], ['stats', 'home']],
  },
  {
    name: 'on the divider, cross into the next tile in the release frame',
    run: async (page) => {
      const body = await box(page, '.pane[data-pane="b"] .body');
      const handle = await box(page, '.wm .split.row > .handle');
      return [
        'settings',
        { x: handle.x + handle.width / 2, y: body.y + 200 },
        { x: body.x + 4, y: body.y + 200 },
      ];
    },
    want: [['docs', 'account'], ['settings'], ['stats', 'home']],
  },
  // A quick flick at a tile's edge carries on past it in the release frame, here into the bar (top on a wide
  // screen, bottom on a phone). That point is on no tile; the preview had shown the split, so it lands.
  {
    name: 'edge of the next tile, a flick carries the release into the bar',
    run: async (page) => {
      const body = await box(page, '.pane[data-pane="b"] .body');
      const bar = await box(page, '.bar');
      const above = bar.y < body.y;
      const x = body.x + body.width / 2;
      return [
        'settings',
        { x, y: above ? body.y + 12 : body.y + body.height - 12 },
        { x, y: bar.y + bar.height / 2 },
        above
          ? [['docs', 'account'], ['settings'], ['stats', 'home']]
          : [['docs', 'account'], ['stats', 'home'], ['settings']],
      ];
    },
    far: true,
  },
  {
    name: 'dragged slowly onto the bar, nothing drops',
    run: async (page) => ['settings', at(await box(page, '.bar'), 0.5, 0.5)],
    want: [
      ['docs', 'settings', 'account'],
      ['stats', 'home'],
    ],
  },
  {
    name: 'released in the frame after the target changed',
    run: async (page) => {
      const body = await box(page, '.pane[data-pane="b"] .body');
      return ['settings', at(body, 0.5, 0.92)];
    },
    want: [['docs', 'account'], ['stats', 'home'], ['settings']],
  },
];

/** The dragged label is above the divider it crosses, and the preview's whole border lies inside its tile (Post 357107). */
async function stacking(page, cdp, kind) {
  const from = at(await box(page, '.tab[data-view="settings"]'), 0.3, 0.5);
  const divider = await box(page, '.wm .split.row > .handle');
  const io = input(cdp, kind);
  await io.down(from);
  // The label hangs 12px right of and 8px below the pointer.
  await io.move({ x: divider.x - 16, y: divider.y + 200 });
  await page.locator('.layer .drop:visible').waitFor();
  await frames(page, 2);
  const seen = await page.evaluate(() => {
    const rect = (s) => document.querySelector(s).getBoundingClientRect();
    const [ghost, line] = [rect('.ghost'), rect('.wm .split.row > .handle')];
    const [mark, tile] = [rect('.drop'), rect('.pane[data-pane="a"]')];
    document.querySelector('.ghost').style.setProperty('pointer-events', 'auto', 'important');
    return {
      crosses: ghost.left < line.left && ghost.right > line.right,
      top: document.elementFromPoint(line.left + line.width / 2, ghost.top + ghost.height / 2)
        ?.className,
      inside: mark.right <= tile.right + 0.5 && mark.bottom <= tile.bottom + 0.5,
    };
  });
  await io.up();
  assert.deepEqual(seen, { crosses: true, top: 'ghost', inside: true });
}

// What a browser can do to a held button before it tells of the release. Mouse only: a finger's cancel means that the
// browser took the gesture for a scroll, and no release follows.
const upsets = {
  'the capture is lost': () => document.querySelector('.layer').releasePointerCapture(1),
  'the window loses focus': () => window.dispatchEvent(new Event('blur')),
  'the mouse is cancelled': () =>
    document
      .querySelector('.layer')
      .dispatchEvent(
        new PointerEvent('pointercancel', { bubbles: true, pointerId: 1, pointerType: 'mouse' }),
      ),
  'the release is never told': () =>
    window.addEventListener('pointerup', (e) => e.stopImmediatePropagation(), {
      capture: true,
      once: true,
    }),
};

/** The owner's recording: a tab dropped in the free part of another tile's strip, where the caret showed. */
async function upsetDrop(page, cdp, upset) {
  const from = at(await box(page, '.tab[data-view="settings"]'), 0.3, 0.5);
  const to = at(await box(page, '.pane[data-pane="b"] .strip'), 0.85, 0.5);
  // The missing release has to be taken in front of the grab's own listener, so that is set before the press.
  const early = upset === upsets['the release is never told'];
  if (early) await page.evaluate(upset);
  await gesture(page, input(cdp, 'mouse'), from, to, undefined, early ? undefined : upset);
  if (early)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x, y: to.y + 60 });
  await pause(50);
  assert.deepEqual(await state(page), [
    ['docs', 'account'],
    ['stats', 'home', 'settings'],
  ]);
  assert.equal(await page.locator('.layer :is(.ghost,.drop)').count(), 0);
}

const weights = (page) =>
  page.locator('.wm .split.row > .cell').evaluateAll((c) => c.map((x) => x.style.flexGrow));

async function upsetResize(page, cdp, upset) {
  const from = at(await box(page, '.wm .split.row > .handle'), 0.5, 0.5);
  const io = input(cdp, 'mouse');
  await io.down(from);
  for (let i = 1; i <= 6; i++) await io.move({ x: from.x - i * 8, y: from.y });
  await frames(page, 2);
  const [shown] = await weights(page);
  assert.notEqual(shown, '0.5');
  await page.evaluate(upset);
  await io.up();
  await pause(60);
  assert.equal((await weights(page))[0], shown);
}

/** Seven changes in about a second: a tab thrown back and forth and the divider moved between the throws. */
async function rapid(page, cdp) {
  const io = input(cdp, 'mouse');
  const throwTo = async (pane, steps) => {
    const from = at(await box(page, '.tab[data-view="settings"]'), 0.3, 0.5);
    const to = at(await box(page, `.pane[data-pane="${pane}"] .strip`), 0.9, 0.5);
    await io.down(from);
    for (let i = 1; i <= steps; i++)
      await io.move({
        x: from.x + ((to.x - from.x) * i) / steps,
        y: from.y + ((to.y - from.y) * i) / steps,
      });
    await io.up();
    const s = await state(page);
    assert.ok(s[pane === 'a' ? 0 : 1].includes('settings'), `${pane}: ${JSON.stringify(s)}`);
  };
  const started = Date.now();
  for (const [i, pane] of ['b', 'a', 'b', 'a', 'b'].entries()) {
    await throwTo(pane, 2 + (i % 3));
    if (i % 2 === 0) continue;
    const from = at(await box(page, '.wm .split.row > .handle'), 0.5, 0.5);
    const [before] = await weights(page);
    await io.down(from);
    await io.move({ x: from.x + 40, y: from.y });
    await io.up();
    assert.notEqual((await weights(page))[0], before, 'the divider went back');
  }
  console.log(`  7 changes in ${Date.now() - started} ms`);
  const now = async () => [
    await state(page),
    (await weights(page)).map((w) => Number(w).toFixed(4)),
  ];
  const last = await now();
  await pause(300);
  assert.deepEqual(await now(), last, 'changed after the last release');
  // The page's own start layout is set again on load by this check, so the saved one is compared where it is kept.
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), stored);
  assert.deepEqual(
    saved.children.map((c) => c.tabs),
    last[0],
  );
  assert.deepEqual(
    saved.sizes.map((w) => w.toFixed(4)),
    last[1],
  );
}

async function drop(page, cdp, kind, c) {
  const [view, to, slip, want = c.want] = await c.run(page);
  if (slip && !c.far)
    assert.ok(Math.hypot(slip.x - to.x, slip.y - to.y) <= 11, 'slip beyond SLIP_PX');
  const from = at(await box(page, `.tab[data-view="${view}"]`), 0.3, 0.5);
  await gesture(page, input(cdp, kind), from, to, slip);
  assert.deepEqual(await state(page), want);
  assert.equal(await page.locator('.layer :is(.ghost,.drop)').count(), 0);
}

async function resize(page, cdp, kind) {
  const handle = await box(page, '.wm .split.row > .handle');
  const from = at(handle, 0.5, 0.5);
  const to = { x: from.x - handle.x * 0.3, y: from.y };
  const grow = () =>
    page
      .locator('.wm .split.row > .cell')
      .first()
      .evaluate((c) => c.style.flexGrow);
  const io = input(cdp, kind === 'touch' ? 'touch' : 'mouse');
  await io.down(from);
  for (let i = 1; i <= 8; i++) {
    await io.move({ x: from.x + ((to.x - from.x) * i) / 8, y: from.y });
    await pause(16);
  }
  await frames(page, 2);
  const shown = await grow();
  await page.evaluate(() =>
    setTimeout(() => {
      const t = performance.now();
      while (performance.now() - t < 120);
    }),
  );
  await pause(20);
  await Promise.all([io.move({ x: to.x + 10, y: to.y }), io.up()]);
  await pause(250);
  assert.notEqual(shown, '0.5');
  assert.equal(await grow(), shown);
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
  const checks = [
    ...drops.map((c) => [c.name, (page, cdp, kind) => drop(page, cdp, kind, c)]),
    ['divider, slip back', resize],
    ['drag marks above the divider', stacking],
  ];
  const mouseOnly = [
    ...Object.entries(upsets).map(([name, upset]) => [
      `tab: ${name}`,
      (page, cdp) => upsetDrop(page, cdp, upset),
    ]),
    [
      'divider: the window loses focus',
      (page, cdp) => upsetResize(page, cdp, upsets['the window loses focus']),
    ],
    [
      'divider: the capture is lost',
      (page, cdp) =>
        upsetResize(page, cdp, () =>
          document.querySelector('.handle.active').releasePointerCapture(1),
        ),
    ],
    ['quick changes in a row stay', rapid],
  ];
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7) ?? '';
  let failures = 0;
  // Each width in its own lane, two at a time: a gesture needs its frames on a busy host.
  const lane = async (width) => {
    for (const kind of ['mouse', 'touch'])
      for (const [name, check] of [
        ...checks,
        ...(kind === 'mouse' && width === 1440 ? mouseOnly : []),
      ].filter(([name]) => name.includes(only))) {
        const context = await browser.newContext({
          viewport: { width, height: width === 390 ? 844 : 900 },
          locale: 'en-US',
          serviceWorkers: 'block',
          hasTouch: kind === 'touch',
        });
        try {
          await context.route('**/*', (route) =>
            route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
          );
          await context.routeWebSocket('**/*', (socket) => socket.close());
          await context.addInitScript(
            ({ stored, initial }) => {
              localStorage.setItem(stored, JSON.stringify(initial));
              localStorage.setItem(
                'lkjstr:mock',
                JSON.stringify({ live: false, accounts: 'none' }),
              );
              localStorage.setItem(
                'lkjstr:settings',
                JSON.stringify({ language: 'en', theme: 'light' }),
              );
            },
            { stored, initial },
          );
          const page = await context.newPage();
          page.setDefaultTimeout(2000);
          // Loading the app can be slow on a busy host; only gestures need to be quick.
          page.setDefaultNavigationTimeout(30000);
          const errors = [];
          page.on('pageerror', (e) => errors.push(e.message));
          await page.goto(base);
          await page.locator('.pane[data-pane="b"]').waitFor({ timeout: 30000 });
          // The phone strip scrolls; bring the grabbed tab fully into its tile.
          // Still loading: the first page of a cold start can go without frames for seconds.
          await page
            .locator('.tab[data-view="settings"]')
            .scrollIntoViewIfNeeded({ timeout: 30000 });
          const cdp = await context.newCDPSession(page);
          await check(page, cdp, kind);
          assert.deepEqual(errors, []);
          console.log('PASS', width, kind, name);
        } catch (error) {
          failures++;
          console.error('FAIL', width, kind, name, error.message);
        } finally {
          await context.close();
        }
      }
  };
  await Promise.all([lane(1440), lane(390)]);
  assert.equal(failures, 0);
  console.log('ok drop release');
} finally {
  await browser?.close();
  server.kill();
  await exited;
}
