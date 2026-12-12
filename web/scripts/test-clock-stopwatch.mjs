// Clock stopwatch with laps (Post 239228): wall-clock elapsed time across reloads, laps with fastest and slowest,
// the 99-lap bound, a newer view's save replayed rather than overwritten, a newer format left alone, the Clock from
// before the stopwatch saving timers without touching it, and the four section tabs fitting the bar in both
// languages. Needs LAVA89_CHROME or a Playwright Chromium.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const root = resolve(import.meta.dirname, '../..');
// Both Clocks are served from one origin so they share storage: this one and the Clock released before the stopwatch
// (v0.4.170), as a device that has not updated yet would run it.
const origin = 'http://clock.test';
const file = `${origin}/clock.html`;
const oldFile = `${origin}/before.html`;
const pages = {
  '/clock.html': readFileSync(join(root, 'napplets/clock.html')),
  '/before.html': execFileSync('git', ['show', 'cd1422c31:napplets/clock.html'], { cwd: root }),
};
const start = new Date('2026-12-13T21:00:00+09:00').getTime();
const timerValue = JSON.stringify({
  v: 1,
  snd: [1, start - 9000],
  timers: [{ id: 't1', u: start - 9000, name: 'Tea', dur: 600000, end: start + 591000, done: 0 }],
  alarms: [
    {
      id: 'a1',
      u: start - 8000,
      name: 'Wake',
      at: '07:00',
      days: [1, 2],
      on: 1,
      since: start - 8000,
      ack: 0,
      snz: 0,
    },
    { id: 'gone', u: start - 7000, del: 1 },
  ],
});
function fixture({ lang, seed }) {
  // One shared store per context, like a napplet's shared storage; the seed lands once before the first load.
  if (seed && !localStorage.getItem('fx')) localStorage.setItem('fx', JSON.stringify(seed));
  const store = () => JSON.parse(localStorage.getItem('fx') || '{}');
  const call =
    (fn) =>
    async (...a) =>
      fn(...a);
  const local = (name) => ({
    getItem: call((k) => JSON.parse(localStorage.getItem(name) || '{}')[k] ?? null),
    setItem: call((k, v) => {
      localStorage.setItem(
        name,
        JSON.stringify({ ...JSON.parse(localStorage.getItem(name) || '{}'), [k]: v }),
      );
    }),
  });
  window.napplet = {
    theme: { get: async () => ({ colors: {}, lang }), onChanged() {} },
    storage: {
      getItem: call((k) => store()[k] ?? null),
      setItem: call((k, v) => {
        const next = { ...store(), [k]: v };
        // The host's shared record holds at most 16 KiB of keys and values together.
        if (new TextEncoder().encode(Object.entries(next).flat().join('')).length > 16 * 1024)
          throw Error('quota');
        localStorage.setItem('fx', JSON.stringify(next));
      }),
      removeItem: call((k) => {
        const { [k]: _, ...rest } = store();
        localStorage.setItem('fx', JSON.stringify(rest));
      }),
      instance: local('fxi'),
    },
  };
}
const browser = await chromium.launch({
  executablePath: process.env.LAVA89_CHROME,
  args: ['--no-sandbox'],
});
async function open({ lang = 'en-US', seed, width = 420, height = 760 } = {}) {
  const ctx = await browser.newContext({
    locale: lang,
    timezoneId: 'Asia/Tokyo',
    viewport: { width, height },
  });
  await ctx.route(`${origin}/**`, (route) => {
    const body = pages[new URL(route.request().url()).pathname];
    return body ? route.fulfill({ body, contentType: 'text/html' }) : route.abort();
  });
  await ctx.addInitScript(fixture, { lang, seed });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install({ time: start });
  await page.goto(file);
  await page.clock.pauseAt(start + 1000);
  await page.waitForSelector('#time');
  return { ctx, page, errors };
}
const stored = (page, key) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem('fx') || '{}')[k] ?? null, key);
const saved = async (page) => JSON.parse(await stored(page, 'stopwatch'));
const readout = (page) => page.locator('#swTime').innerText();
const laps = (page) =>
  page
    .locator('#laps .lap:not(.head)')
    .evaluateAll((rows) =>
      rows.map((r) =>
        [...r.children].map((c) => c.innerText.replace(/\s+/g, ' ').trim()).join(' | '),
      ),
    );
const run = async (page, ms) => {
  await page.clock.runFor(ms);
};
try {
  // 1. Empty stopwatch: Start only; Lap waits for a running stopwatch. Existing timers stay as saved.
  let { ctx, page, errors } = await open({ seed: { timer: timerValue } });
  await page.click('#tabS');
  await page.locator('#pS').waitFor();
  assert.equal(await readout(page), '00:00.00');
  assert.equal(await page.locator('#swGo').innerText(), 'Start');
  assert.equal(await page.locator('#swL').isDisabled(), true);
  assert.match(await page.locator('#swIdle').innerText(), /press Lap/);
  assert.equal(
    await page.locator('.snd').isVisible(),
    false,
    'the silent stopwatch leaves the sound switch out',
  );

  // 2. Start, laps of 1.23 s, 2.50 s and 0.75 s: newest first, the running lap on top, fastest and slowest tagged.
  await page.click('#swGo');
  await run(page, 1234);
  // The hundredths move with animation frames, so the readout may trail the clock by one frame.
  assert.match(await readout(page), /^00:01\.2[0-3]$/);
  await page.click('#swL');
  await run(page, 2500);
  await page.click('#swL');
  await run(page, 750);
  await page.click('#swL');
  await run(page, 400);
  let state = await saved(page);
  assert.ok(state.at > 0 && state.acc === 0, 'running from a wall-clock start');
  assert.deepEqual(
    state.laps.map((x) => x - state.laps[0] + 1234),
    [1234, 3734, 4484],
  );
  const rows = await laps(page);
  assert.match(rows[0], /^Lap 4 \| 00:00\.(3[89]|40) \| 00:04\.(8[678])$/);
  assert.deepEqual(rows.slice(1), [
    'Lap 3 Fastest | 00:00.75 | 00:04.48',
    'Lap 2 Slowest | 00:02.50 | 00:03.73',
    'Lap 1 | 00:01.23 | 00:01.23',
  ]);
  assert.equal(await page.locator('#laps .lap.live').count(), 1);
  assert.equal(await page.locator('#swGo').innerText(), 'Stop');
  assert.equal(await stored(page, 'timer'), timerValue, 'timers and alarms are left as they were');

  // 3. Clock tab: a running stopwatch shows a pill that opens its section; the tab carries the live dot elsewhere.
  await page.click('#tabC');
  await page.locator('[data-pill="s"]').waitFor();
  assert.equal(await page.locator('#tabS[data-live]').count(), 1);
  await page.click('[data-pill="s"]');
  assert.equal(await page.locator('#app').getAttribute('data-tab'), 's');

  // 4. Closed for a minute while running, then reopened: the time comes from the wall clock.
  await page.clock.fastForward(60000);
  await page.reload();
  await page.locator('#pS').waitFor();
  await page.waitForFunction(() => document.querySelector('#swMain').textContent === '01:04');
  assert.equal((await laps(page)).length, 4);

  // 5. Stop freezes the time; Resume and Reset replace Stop and Lap; the stopped time survives a reload.
  await page.click('#swGo');
  const frozen = await readout(page);
  await run(page, 5000);
  assert.equal(await readout(page), frozen);
  assert.deepEqual(
    [await page.locator('#swGo').innerText(), await page.locator('#swL').innerText()],
    ['Resume', 'Reset'],
  );
  await page.reload();
  await page.locator('#pS').waitFor();
  await page.waitForFunction((t) => document.querySelector('#swTime').innerText === t, frozen);
  assert.equal(await page.locator('[data-pill="s"]').count(), 0);
  assert.deepEqual(errors, [], errors.join('\n'));
  await ctx.close();

  // 6. Another view saved a lap after this one last read: this view's lap is replayed onto it, so both stay.
  ({ ctx, page, errors } = await open({ seed: { timer: timerValue } }));
  await page.click('#tabS');
  await page.click('#swGo');
  await run(page, 2000);
  await page.evaluate(() => {
    const all = JSON.parse(localStorage.getItem('fx'));
    const s = JSON.parse(all.stopwatch);
    all.stopwatch = JSON.stringify({ ...s, u: s.u + 1, laps: [1500] });
    localStorage.setItem('fx', JSON.stringify(all));
  });
  await page.click('#swL');
  await page.waitForFunction(
    () => JSON.parse(JSON.parse(localStorage.getItem('fx')).stopwatch).laps.length === 2,
  );
  state = await saved(page);
  assert.deepEqual(state.laps, [1500, 2000]);
  assert.deepEqual((await laps(page)).slice(1), [
    'Lap 2 | 00:00.50 | 00:02.00',
    'Lap 1 | 00:01.50 | 00:01.50',
  ]);

  // 7. The Clock from before the stopwatch saves a timer on the same storage and leaves the stopwatch alone.
  const before = await stored(page, 'stopwatch');
  const old = await ctx.newPage();
  await old.goto(oldFile);
  await old.click('#tabT');
  await old.locator('.chip').first().click();
  await old.waitForFunction(
    () => JSON.parse(JSON.parse(localStorage.getItem('fx')).timer).timers.length === 2,
  );
  assert.equal(await stored(page, 'stopwatch'), before);
  await old.close();

  // 8. Reset clears time and laps and is saved; the timer the older Clock added stays.
  await page.click('#swGo');
  await page.click('#swL');
  state = await saved(page);
  assert.deepEqual([state.at, state.acc, state.laps], [0, 0, []]);
  assert.equal(JSON.parse(await stored(page, 'timer')).timers.length, 2);
  assert.deepEqual(errors, [], errors.join('\n'));
  await ctx.close();

  // 9. At 99 laps Lap is disabled and says why; a full stopwatch still fits beside a 15000-character timer value.
  const full = { v: 1, u: start - 5000, at: start - 3_600_000, acc: 359_000_000, laps: [] };
  for (let i = 1; i <= 98; i++) full.laps.push(359_000_000 + i * 36_000);
  const bigTimer = JSON.stringify({
    ...JSON.parse(timerValue),
    pad: 'x'.repeat(15000 - timerValue.length - 9),
  });
  ({ ctx, page, errors } = await open({
    seed: { timer: bigTimer, stopwatch: JSON.stringify(full) },
  }));
  await page.click('#tabS');
  await page.click('#swL');
  await page.waitForFunction(
    () => JSON.parse(JSON.parse(localStorage.getItem('fx')).stopwatch).laps.length === 99,
  );
  assert.equal(await page.locator('#swL').isDisabled(), true);
  assert.match(await page.locator('#sNote').innerText(), /99 laps recorded/);
  assert.match(await readout(page), /^10\d:\d\d:\d\d\.\d\d$/);
  assert.equal(await stored(page, 'timer'), bigTimer);
  await ctx.close();

  // 10. A stopwatch saved by a newer format is shown read-only and never rewritten.
  const newer = JSON.stringify({ v: 2, u: start, at: 0, acc: 0, laps: [] });
  ({ ctx, page, errors } = await open({ seed: { stopwatch: newer } }));
  await page.click('#tabS');
  await page.click('#swGo');
  await run(page, 1000);
  assert.match(await page.locator('#sNote').innerText(), /newer version/);
  assert.equal(await stored(page, 'stopwatch'), newer);
  await ctx.close();

  // 11. Japanese words, and a wide tile showing a running stopwatch beside the dial without a saved section.
  ({ ctx, page, errors } = await open({ lang: 'ja-JP', width: 1200, height: 800 }));
  await page.click('#tabS');
  await page.click('#swGo');
  assert.equal(await page.locator('#swGo').innerText(), '止める');
  await page.evaluate(() => localStorage.removeItem('fxi'));
  await page.reload();
  await page.locator('#pS').waitFor();
  assert.equal(await page.locator('#app').getAttribute('data-side'), 's');
  assert.equal(await page.locator('#pC').isVisible(), true);
  assert.equal(await page.locator('#tabS').innerText(), 'ストップウォッチ');
  await page.click('#swL');
  assert.match((await laps(page))[1], /^ラップ 1 \| /);
  assert.deepEqual(errors, [], errors.join('\n'));
  await ctx.close();

  // 12. Four tabs and the sound switch stay inside the bar from 250 to 759 px, in English and Japanese. Where labels
  // give way to icons, the names stay as accessible names and tooltips; the stage does not change with the section.
  const stages = {};
  for (const lang of ['en-US', 'ja-JP']) {
    ({ ctx, page, errors } = await open({ lang, seed: { timer: timerValue } }));
    for (const width of [250, 300, 320, 360, 390, 430, 600, 759]) {
      await page.setViewportSize({ width, height: 700 });
      let stage;
      for (const tab of ['#tabT', '#tabS']) {
        await page.click(tab);
        const got = await page.evaluate(() => {
          const bar = document.querySelector('.bar').getBoundingClientRect();
          const parts = [...document.querySelectorAll('.tab,.snd')].filter((e) => e.offsetWidth);
          const inside = parts.every((e) => {
            const r = e.getBoundingClientRect();
            return (
              r.left >= bar.left - 0.5 &&
              r.right <= bar.right + 0.5 &&
              e.scrollWidth <= e.clientWidth + 1
            );
          });
          const fit = document.querySelector('#app').dataset.fit || '0';
          const named = parts.every(
            (e) => e.querySelector('span').textContent && (fit !== '2' || e.title),
          );
          return { ok: inside && named && document.documentElement.scrollWidth <= innerWidth, fit };
        });
        assert.ok(
          got.ok,
          `${lang} ${width}px ${tab}: the section tabs and sound switch fit and keep their names`,
        );
        assert.ok(
          stage === undefined || stage === got.fit,
          `${lang} ${width}px: the bar stage follows the section`,
        );
        stage = got.fit;
      }
      stages[`${lang} ${width}`] = stage;
    }
    assert.deepEqual(errors, [], errors.join('\n'));
    await ctx.close();
  }
  assert.equal(stages['en-US 759'], '0', 'full labels on a 759 px tile');
  console.log('bar stages', JSON.stringify(stages));
  console.log(
    'ok Clock stopwatch: laps, reloads, replayed saves, 99-lap bound, older Clock, words and bar fit',
  );
} finally {
  await browser.close();
}
