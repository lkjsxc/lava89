// Clock napplet timers and alarms (formerly the Timer napplet): wall-clock state, ringing, snooze, alarms, merge, the
// one-time hand-over of Timer's saved value and the dial marks. Needs LAVA89_CHROME or a Playwright Chromium.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const file = pathToFileURL(resolve(import.meta.dirname, '../../napplets/clock.html')).href;
const start = new Date('2026-12-02T12:00:00+09:00').getTime();
function fixture({ lang }) {
  window.__audio = { oscillators: 0 };
  window.AudioContext = class {
    state = 'running';
    currentTime = 0;
    destination = {};
    resume() {
      return Promise.resolve();
    }
    createGain() {
      return {
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect: (n) => n,
      };
    }
    createOscillator() {
      window.__audio.oscillators++;
      return { frequency: {}, connect: (n) => n, start() {}, stop() {} };
    }
  };
  const store = () => JSON.parse(localStorage.getItem('fx') || '{}');
  const call =
    (fn) =>
    async (...a) =>
      fn(...a);
  window.napplet = {
    theme: { get: async () => ({ colors: {}, lang }), onChanged() {} },
    storage: {
      getItem: call((k) => store()[k] ?? null),
      setItem: call((k, v) => {
        if (v.length > 16 * 1024) throw Error('quota');
        localStorage.setItem('fx', JSON.stringify({ ...store(), [k]: v }));
      }),
      // Device-local instance storage keeps the tab's section across reloads.
      instance: {
        getItem: call((k) => JSON.parse(localStorage.getItem('fxi') || '{}')[k] ?? null),
        setItem: call((k, v) => {
          const all = JSON.parse(localStorage.getItem('fxi') || '{}');
          localStorage.setItem('fxi', JSON.stringify({ ...all, [k]: v }));
        }),
      },
      removeItem: call((k) => {
        const { [k]: _, ...rest } = store();
        localStorage.setItem('fx', JSON.stringify(rest));
      }),
    },
  };
}
const browser = await chromium.launch({
  executablePath: process.env.LAVA89_CHROME,
  args: ['--no-sandbox'],
});
async function open(lang = 'en-US') {
  const ctx = await browser.newContext({
    locale: lang,
    timezoneId: 'Asia/Tokyo',
    viewport: { width: 420, height: 760 },
  });
  await ctx.addInitScript(fixture, { lang });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install({ time: start });
  await page.goto(file);
  await page.clock.pauseAt(start + 1000);
  await page.waitForSelector('#time');
  await page.click('#tabT');
  await page.waitForSelector('#tForm');
  return { ctx, page, errors };
}
const saved = (page) =>
  page.evaluate(() => JSON.parse(JSON.parse(localStorage.getItem('fx')).timer));
const digits = (page) => page.locator('#tList .digits').allTextContents();
try {
  // 1. A preset stores an absolute end time; the display counts down from the wall clock.
  let { ctx, page, errors } = await open();
  await page.locator('.chip').nth(1).click();
  await page.waitForFunction(() => localStorage.getItem('fx'));
  let state = await saved(page);
  assert.equal(state.v, 1);
  assert.equal(state.timers.length, 1);
  assert.equal(state.timers[0].end - state.timers[0].dur, state.timers[0].u);
  assert.equal(state.timers[0].dur, 300000);
  assert.deepEqual(await digits(page), ['05:00']);
  await page.clock.runFor(60010);
  assert.deepEqual(await digits(page), ['04:00']);

  // 2. Closed for two minutes, then reopened: remaining time comes from the clock, not a counter.
  await page.clock.fastForward(120000);
  await page.reload();
  await page.clock.runFor(10);
  await page.waitForSelector('#tList .card');
  assert.deepEqual(await digits(page), ['02:00']);

  // 3. At the end it rings (banner + chime), Snooze moves the end 5 min, ringing again later.
  await page.clock.runFor(120000);
  await page.waitForSelector('.ringcard');
  assert.match(await page.locator('.ringcard').innerText(), /Timer/);
  assert.ok((await page.evaluate(() => window.__audio.oscillators)) >= 3, 'chime played');
  const snoozedAt = await page.evaluate(() => Date.now());
  await page.getByRole('button', { name: 'Snooze 5 min' }).click();
  assert.equal(await page.locator('.ringcard').count(), 0);
  state = await saved(page);
  assert.ok(Math.abs(state.timers[0].end - (snoozedAt + 300000)) < 50, 'snooze adds five minutes');
  await page.clock.runFor(301100);
  await page.waitForSelector('.ringcard');
  await page.getByRole('button', { name: 'Stop' }).click();
  assert.equal(await page.locator('.ringcard').count(), 0);
  assert.match(await page.locator('#tList .meta').innerText(), /Ended \d{1,2}:\d\d/);

  // 4. Reopened long after the end: shown as ended, never as a late alarm.
  await page.locator('.cardacts .btn', { hasText: 'Restart' }).click();
  await page.clock.fastForward(30 * 60000);
  await page.reload();
  await page.waitForSelector('#tList .card');
  assert.equal(await page.locator('.ringcard').count(), 0);
  assert.match(await page.locator('#tList .meta').innerText(), /Ended/);
  assert.deepEqual(await digits(page), ['00:00']);

  // 5. Custom entry and validation.
  await page.fill('#tDur', '1:30');
  await page.click('#tGo');
  assert.ok((await digits(page)).includes('01:30'));
  await page.fill('#tDur', 'abc');
  await page.click('#tGo');
  assert.match(await page.locator('#tNote').innerText(), /Enter minutes/);

  // 6. Alarm: rings at the time, Snooze defers it, Stop turns a one-shot alarm off; weekday chips toggle.
  await page.locator('#tabA').click();
  const at = await page.evaluate(() => {
    const d = new Date(Date.now() + 2 * 60000);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  });
  await page.fill('#aTime', at);
  await page.locator('#aGo').click();
  state = await saved(page);
  assert.equal(state.alarms[0].at, at);
  assert.match(await page.locator('#aList .meta').innerText(), /Next: Today/);
  await page.locator('.day').nth(2).click();
  assert.deepEqual((await saved(page)).alarms[0].days, [2]);
  await page.locator('.day[aria-pressed=true]').click();
  assert.deepEqual((await saved(page)).alarms[0].days, []);
  await page.clock.runFor(60000);
  assert.equal(await page.locator('.ringcard').count(), 0);
  await page.clock.runFor(61000);
  await page.waitForSelector('.ringcard:has-text("Alarm")');
  await page
    .locator('.ringcard', { hasText: 'Alarm' })
    .getByRole('button', { name: 'Snooze 5 min' })
    .click();
  assert.match(await page.locator('#aList .meta').innerText(), /Snoozed until/);
  await page.clock.runFor(301100);
  await page.waitForSelector('.ringcard:has-text("Alarm")');
  await page
    .locator('.ringcard', { hasText: 'Alarm' })
    .getByRole('button', { name: 'Stop' })
    .click();
  assert.equal((await saved(page)).alarms[0].on, 0);
  assert.equal(errors.length, 0, errors.join('\n'));
  await ctx.close();

  // 7. Merge: a newer item written by another device appears; an older copy never wins.
  ({ ctx, page, errors } = await open());
  await page.evaluate((s) => {
    const other = {
      v: 1,
      snd: [1, 0],
      alarms: [],
      timers: [{ id: 'remote', u: s + 5000, name: 'Tea', dur: 180000, end: s + 185000, done: 0 }],
    };
    localStorage.setItem('fx', JSON.stringify({ timer: JSON.stringify(other) }));
  }, start);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.clock.runFor(16000);
  await page.waitForSelector('#tList .card');
  assert.match(await page.locator('#tList .meta').innerText(), /Tea/);
  await page.evaluate((s) => {
    const o = JSON.parse(JSON.parse(localStorage.getItem('fx')).timer);
    o.timers = [{ id: 'remote', u: s, name: 'Old', dur: 1, end: s + 1, done: 0 }];
    localStorage.setItem('fx', JSON.stringify({ timer: JSON.stringify(o) }));
  }, start);
  await page.clock.runFor(16000);
  assert.match(await page.locator('#tList .meta').innerText(), /Tea/);
  // A newer schema version is neither read nor overwritten.
  await page.evaluate(() =>
    localStorage.setItem('fx', JSON.stringify({ timer: JSON.stringify({ v: 2, x: 1 }) })),
  );
  await page.clock.runFor(16000);
  await page.locator('.chip').nth(0).click();
  assert.equal(
    JSON.parse(JSON.parse(await page.evaluate(() => localStorage.getItem('fx'))).timer).v,
    2,
  );
  assert.equal(errors.length, 0, errors.join('\n'));
  await ctx.close();

  // 8. Full lists stay inside the 16 KiB quota; Japanese strings render.
  ({ ctx, page, errors } = await open('ja-JP'));
  await page.setViewportSize({ width: 1000, height: 800 });
  for (let i = 0; i < 12; i++) {
    await page.fill('#tName', `長い名前のタイマー${i}`.padEnd(40, '長'));
    await page
      .locator('.chip')
      .nth(i % 4)
      .click();
  }
  // Wide tiles show the dial beside one list at a time.
  await page.click('#tabA');
  for (let i = 0; i < 12; i++) {
    await page.fill('#aName', 'あ'.repeat(40));
    await page.click('#aGo');
  }
  await page.click('#tabT');
  await page.waitForTimeout(100);
  state = await saved(page);
  assert.ok(JSON.stringify(state).length < 16 * 1024, 'within quota');
  assert.equal(state.timers.length, 12);
  assert.match(await page.locator('#tabT').innerText(), /タイマー/);
  assert.match(await page.locator('#tList .meta').first().innerText(), /に終了予定/);
  assert.equal(errors.length, 0, errors.join('\n'));
  await ctx.close();

  // 9. Timer's saved value, handed over once as "timer.adopted", is merged item by item and then removed.
  ({ ctx, page, errors } = await open());
  await page.evaluate((s) => {
    const own = {
      v: 1,
      snd: [1, 0],
      alarms: [],
      timers: [{ id: 'own', u: s, name: 'Own', dur: 6e5, end: s + 6e5, done: 0 }],
    };
    const old = {
      v: 1,
      snd: [0, s + 1],
      timers: [{ id: 'old', u: s, name: 'From Timer', dur: 9e5, end: s + 9e5, done: 0 }],
      alarms: [
        {
          id: 'wake',
          u: s,
          name: 'Wake',
          at: '07:00',
          days: [1, 2, 3, 4, 5],
          on: 1,
          since: s,
          ack: 0,
          snz: 0,
        },
      ],
    };
    localStorage.setItem(
      'fx',
      JSON.stringify({ timer: JSON.stringify(own), 'timer.adopted': JSON.stringify(old) }),
    );
  }, start);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.clock.runFor(500);
  await page.waitForFunction(() => !('timer.adopted' in JSON.parse(localStorage.getItem('fx'))));
  state = await saved(page);
  assert.deepEqual(state.timers.map(({ id }) => id).sort(), ['old', 'own']);
  assert.deepEqual(
    state.alarms.map(({ id }) => id),
    ['wake'],
  );
  assert.equal(state.snd[0], 0, 'the newer sound choice wins');
  assert.equal(await page.locator('#tList .card').count(), 2);

  // 10. The dial marks the soonest timer's remaining minutes and the next alarm within 12 hours; the status pills
  // under the dial open their sections.
  await page.click('#tabC');
  await page.locator('#marks .arc').waitFor({ state: 'attached' });
  assert.equal(
    await page.locator('#marks .pin').count(),
    0,
    'Monday 07:00 is more than 12 hours away',
  );
  assert.match(await page.locator('[data-pill="t"]').innerText(), /Own/);
  assert.match(await page.locator('[data-pill="a"]').innerText(), /7:00/);
  await page.click('#tabA');
  await page.fill('#aTime', '15:00');
  await page.click('#aGo');
  await page.click('#tabC');
  await page.locator('#marks .pin').waitFor({ state: 'attached' });
  await page.click('[data-pill="t"]');
  assert.equal(await page.locator('#app').getAttribute('data-tab'), 't');
  assert.equal(errors.length, 0, errors.join('\n'));
  await ctx.close();
  console.log(
    'ok Clock timers and alarms: wall-clock state, ringing, snooze, alarms, merge, hand-over, dial marks',
  );
} finally {
  await browser.close();
}
