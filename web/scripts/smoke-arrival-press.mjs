// Post 234032: a press aimed at a note's heart lands just after a live note came in at the head and pushed the rows
// down under a resting cursor or finger. Within the guard (250ms for a mouse, 400ms for a finger) it does nothing: no reaction on the note that took the
// place, no thread opened. A press made before the arrival reaches the note it was aimed at.
// Post 234231: a press that begins before the arrival and ends after it does nothing either; a finger's tap used to
// land on the note that slid under it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const feed = '.view[data-kind="home"]';
const ARRIVAL_MS = 2600; // the mock's live interval; Home gets every third, about 7.8s apart
const cases = [
  { kind: 'mouse', width: 1440, deltas: [-40, 60, 180], during: [10, 120] },
  { kind: 'touch', width: 390, deltas: [-40, 60, 300], during: [10, 120] },
];

async function run(browser, base, { kind, width, deltas, during }) {
  const context = await browser.newContext({
    viewport: { width, height: 1500 },
    locale: 'en-US',
    serviceWorkers: 'block',
    hasTouch: kind === 'touch',
    isMobile: kind === 'touch',
  });
  try {
    await context.route('**/*', (route) =>
      route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
    );
    await context.routeWebSocket('**/*', (s) => s.close());
    await context.addInitScript(() => {
      localStorage.setItem('lkjstr:mock', JSON.stringify({ live: true }));
      localStorage.setItem('lkjstr:settings', JSON.stringify({ language: 'en', theme: 'light' }));
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const cdp = await context.newCDPSession(page);
    /** Down on the point, then up after `held` resolves (40ms by default). */
    const press = async ({ x, y }, held = () => pause(40)) => {
      if (kind === 'touch') {
        const t = (type, p) =>
          cdp.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: p ? [{ x: p.x, y: p.y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] : [],
          });
        await t('touchStart', { x, y });
        await held();
        return t('touchEnd');
      }
      const m = (type) =>
        cdp.send('Input.dispatchMouseEvent', {
          type,
          x,
          y,
          ...(type === 'mouseMoved'
            ? {}
            : { button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }),
        });
      await m('mouseMoved');
      await m('mousePressed');
      await held();
      await m('mouseReleased');
    };
    // A fresh page per press: a press in the list holds later arrivals back from the head.
    const open = async () => {
      await page.goto(base);
      await page.locator(`${feed} .list > .note`).first().waitFor({ timeout: 30000 });
      await pause(3000); // the first window settles before live rows come to the head
      await page.evaluate((feed) => {
        const list = document.querySelector(`${feed} .list`);
        let first = list.querySelector(':scope > .note')?.dataset.key;
        window.__arrivals = 0;
        window.__times = [];
        new ResizeObserver(() => {
          const now = list.querySelector(':scope > .note')?.dataset.key;
          if (now === first) return;
          first = now;
          window.__arrivedAt = performance.now();
          window.__times.push(window.__arrivedAt);
          window.__arrivals++;
        }).observe(list);
      }, feed);
    };
    const arrival = async () => {
      const count = await page.evaluate(() => window.__arrivals);
      await page.waitForFunction((c) => window.__arrivals > c, count, {
        timeout: 4 * ARRIVAL_MS,
        polling: 'raf',
      });
    };
    const aim = () =>
      page.evaluate((feed) => {
        const el = document.querySelector(feed);
        const view = el.getBoundingClientRect();
        const n = [...el.querySelectorAll('.list > .note')].find((n) => {
          const b = n.querySelector('.acts button.a-heart:not([aria-pressed="true"])');
          const r = b?.getBoundingClientRect();
          return r && r.top > view.top + 10 && r.bottom < view.bottom - 60;
        });
        const r = n?.querySelector('.acts button.a-heart').getBoundingClientRect();
        return n && { key: n.dataset.key, x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }, feed);
    const pressed = () =>
      page.evaluate(
        (feed) =>
          [...document.querySelectorAll(`${feed} .list > .note`)]
            .filter((n) => n.querySelector('.acts button.a-heart[aria-pressed="true"]'))
            .map((n) => n.dataset.key),
        feed,
      );
    for (const delta of deltas) {
      await open();
      await arrival(); // live rows are reaching the head
      await pause(300);
      let target = await aim();
      // The reader's cursor rests on the heart they aimed at when the rows move under it.
      if (kind === 'mouse' && target)
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: target.x,
          y: target.y,
        });
      await arrival();
      const since = await page.evaluate(() => performance.now() - window.__arrivedAt);
      if (delta < 0) {
        await pause(ARRIVAL_MS + delta - since);
        target = await aim();
      } else await pause(Math.max(0, delta - since));
      assert.ok(target, 'no heart on screen to aim at');
      const before = await pressed();
      const at = await page.evaluate(() => performance.now() - window.__arrivedAt);
      await press(target);
      await pause(600);
      const added = (await pressed()).filter((key) => !before.includes(key));
      const tabs = await page.evaluate(() =>
        [...document.querySelectorAll('.wm .tab.active')].map((t) => t.dataset.view.split('~')[0]),
      );
      const intentional = delta < 0;
      const outcome = added.length ? (added.join() === target.key ? 'aimed' : 'other') : 'none';
      console.log(kind, `press ${Math.round(at)}ms after an arrival:`, outcome, tabs.join());
      if (intentional) {
        // Rarely the arrival comes early and the press follows it; then it must be held, never misplaced.
        assert.ok(outcome === 'aimed' || outcome === 'none', `${kind} ${delta}: ${outcome}`);
        if (at < ARRIVAL_MS) assert.equal(outcome, 'aimed', `${kind} intentional press`);
      } else {
        assert.equal(outcome, 'none', `${kind} press ${delta}ms after an arrival`);
        assert.ok(
          !tabs.includes('thread'),
          `${kind} press ${delta}ms after an arrival opened a thread`,
        );
      }
    }
    // Down on a heart 100ms before an arrival (expected one gap after the last), up `after` ms after it. On a busy
    // host the arrival can miss the press; that press was an ordinary one and must react to its own note. Try again.
    for (const after of during) {
      let moved = false;
      for (let attempt = 1; !moved; attempt++) {
        await open();
        await arrival();
        await arrival();
        const wait = await page.evaluate(() => {
          const [a, b] = window.__times.slice(-2);
          return 2 * b - a - performance.now();
        });
        await pause(wait - 100);
        const target = await aim();
        assert.ok(target, 'no heart on screen to aim at');
        const before = await pressed();
        const count = await page.evaluate(() => window.__arrivals);
        await press(target, async () => {
          // Past 400ms a tap is a hold: an arrival that late is not this case.
          moved = await page
            .waitForFunction((c) => window.__arrivals > c, count, { timeout: 400, polling: 'raf' })
            .then(
              () => true,
              () => false,
            );
          if (moved) await pause(after);
        });
        await pause(600);
        const added = (await pressed()).filter((key) => !before.includes(key));
        const tabs = await page.evaluate(() =>
          [...document.querySelectorAll('.wm .tab.active')].map(
            (t) => t.dataset.view.split('~')[0],
          ),
        );
        const outcome = added.length ? (added.join() === target.key ? 'aimed' : 'other') : 'none';
        const how = moved ? 'held across an arrival' : 'the arrival missed';
        console.log(kind, `press ${how}, up ${after}ms after:`, outcome);
        if (moved) {
          assert.equal(outcome, 'none', `${kind} press held across an arrival`);
          assert.ok(
            !tabs.includes('thread'),
            `${kind} press held across an arrival opened a thread`,
          );
        } else {
          // It may still have come just before the press, which may then be held, never misplaced.
          assert.ok(outcome !== 'other', `${kind} ordinary press reacted to another note`);
          assert.ok(attempt < 4, `${kind}: no arrival came during the press in ${attempt} tries`);
        }
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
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
  const base = String((await once(server.stdout, 'data'))[0]).trim();
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox'],
  });
  for (const c of cases) await run(browser, base, c);
  console.log('ok arrival press');
} finally {
  await browser?.close();
  server.kill();
  await exited;
}
