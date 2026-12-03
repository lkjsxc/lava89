import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { noteToPlace, timeScale } from '../src/views/time-scale.ts';
import { installRailEndFixture } from './rail-end-fixture.mjs';

const report = process.env.RAIL_END_SHOTS;
const before = process.env.RAIL_END_BEFORE === '1';
const captureStrokes = process.env.RAIL_END_CAPTURE_STROKE?.split(',').map(Number);
const only = process.env.RAIL_END_TABS?.split(',');
const tabsDoc = await readFile(new URL('../../docs/time-rail.md', import.meta.url), 'utf8');
const tabs = [
  'activity',
  'custom',
  ...[...tabsDoc.matchAll(/^\| `([\w~-]+)` \|/gm)].map((m) => m[1]),
];
const peer = 'a'.repeat(64);
const stateFor = (tab) => {
  const [kind, show] = tab.split('~');
  switch (kind) {
    case 'home':
      return { filter: { news: show === 'news' } };
    case 'their-home':
      return { pubkey: peer };
    case 'profile':
      return { pubkey: peer, show };
    case 'search':
      return { text: 'rail history' };
    case 'custom':
      return { customFeed: ['kind', 1] };
    case 'hashtag':
      return { tag: 'rail-history' };
    case 'channel':
      return { id: peer };
    case 'relay':
      return { relay: 'ws://127.0.0.1:1' };
    case 'message':
      return { participants: [peer] };
    default:
      return {};
  }
};

const server = spawn(process.execPath, [
  'scripts/serve.ts',
  '--port=0',
  '--test-relay=ws://127.0.0.1:1',
  ...(process.env.RAIL_END_DIST ? [`--dist=${process.env.RAIL_END_DIST}`] : []),
]);
const base = await new Promise((resolve, reject) => {
  server.stdout.once('data', (data) => resolve(String(data).trim()));
  server.once('error', reject);
  server.once('exit', (code) => reject(new Error(`serve exited ${code}`)));
});

async function measure(view) {
  return view.evaluate(async (el) => {
    // Let the rows' scroll event and the rail's next paint run before reading both.
    const record = window.railEndRecords;
    for (let attempt = 0; attempt < 8; attempt++) {
      const prior = record.frames.at(-1);
      const scroll = el.scrollTop;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      if (prior === record.frames.at(-1) && scroll === el.scrollTop) break;
    }
    const rail = el.querySelector('.time-rail');
    const grip = rail.querySelector('.time-grip');
    const top = el.getBoundingClientRect().top;
    const rows = [...el.querySelectorAll('.list > [data-key]:not(.day)')].filter((node) =>
      /^[0-9a-f]{64}$/.test(node.dataset.key),
    );
    const visible = rows.find((row) => row.getBoundingClientRect().bottom > top + 1);
    const keys = rows.map((row) => Number.parseInt(row.dataset.key, 16) - 1);
    const exact = !['message', 'messages'].includes(el.dataset.kind);
    const frame = record.frames.findLast(({ rows }) =>
      exact
        ? keys[0] === rows[0] && keys.length === rows.length
        : keys[0] >= rows[0] && keys.at(-1) <= rows.at(-1),
    );
    return {
      row: visible?.dataset.key,
      keys,
      frame,
      total: record.total,
      replies: record.replies,
      keysSent: record.keys,
      topY: parseFloat(grip.style.top),
      height: rail.clientHeight,
      years: [...rail.querySelectorAll('.time-year')].map((el) => el.textContent),
      current: rail.querySelector('.time-year.current')?.textContent,
      label: rail.querySelector('.scrub:not([hidden])')?.textContent,
      open: rail.classList.contains('open-end'),
      activity: el.dataset.kind === 'activity',
      scroll: el.scrollTop,
    };
  });
}

function agree(sample) {
  const { keys, frame } = sample;
  assert.ok(
    keys.length > 0 && keys[0] >= frame.rows[0],
    'window head differs from the delivered rows',
  );
  assert.ok(keys.at(-1) <= frame.rows.at(-1), 'rows extend past the delivered window');
  assert.ok(
    keys.every((key, i) => key === keys[0] + i),
    'window has duplicate or skipped rows',
  );
  const pos = frame.timeline.positions.find(({ key }) => key === sample.row);
  assert.ok(pos, 'reading row has no matching rail position');
  const bands = timeScale(frame.timeline.months, sample.height - 40);
  const expectedY = 20 + noteToPlace(bands, pos);
  assert.ok(
    Math.abs(sample.topY - expectedY) < 1,
    `grip ${sample.topY}px differs from reading row ${Number.parseInt(pos.key, 16)} at ${expectedY}px`,
  );
  assert.ok(
    sample.years.includes(String(new Date(frame.timeline.oldest).getUTCFullYear())),
    'oldest year marker is missing',
  );
  const readingYear = String(new Date(pos.at).getUTCFullYear());
  if (sample.years.includes(readingYear)) assert.equal(sample.current, readingYear);
  // Activity can still have an older relay read when a cache snapshot arrives.
  if (!sample.activity || frame.retained === sample.total)
    assert.equal(sample.open, frame.retained < sample.total, 'rail exhaustion marker');
}

async function visit(browser, tab, width, held) {
  const captureStroke = captureStrokes?.[width === 390 ? 0 : 1] ?? captureStrokes?.[0];
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    timezoneId: 'UTC',
    locale: 'en-US',
    colorScheme: 'light',
  });
  const issues = [];
  let stroke = 0;
  try {
    await context.route('**/*', (route) =>
      route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
    );
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await context.addInitScript(installRailEndFixture, { tab, state: stateFor(tab) });
    const page = await context.newPage();
    page.on('pageerror', (err) => issues.push(err.message));
    await page.goto(base);
    const view = page.locator(`.pane.cur .view[data-kind="${tab.split('~')[0]}"]:visible`);
    await view.locator('.time-rail:not(.plain):not([hidden])').waitFor({ timeout: 5000 });
    await view.focus();
    const cdp = await context.newCDPSession(page);
    const key = (type, autoRepeat) =>
      cdp.send('Input.dispatchKeyEvent', {
        type,
        autoRepeat,
        key: 'End',
        code: 'End',
        windowsVirtualKeyCode: 35,
        nativeVirtualKeyCode: 35,
      });
    let sample = await measure(view);
    let covered = -1;
    let firstBad;
    let captured = false;
    let advancedAt = 0;
    const pages = [];
    const takesShots = report && (only?.[0] ?? 'activity') === tab;
    const capture = async () => {
      if (!takesShots || captured) return;
      captured = true;
      await page.screenshot({
        path: `${report}/${before ? 'before' : 'after'}-${tab}-${width}-${held ? 'held' : 'press'}.png`,
      });
    };
    for (stroke = 1; stroke <= 85; stroke++) {
      await key('rawKeyDown', held && stroke > 1);
      if (!held) await key('keyUp', false);
      await page.waitForTimeout(65);
      sample = await measure(view);
      const rows = sample.frame?.rows;
      const matching = rows && sample.keys[0] >= rows[0] && sample.keys.at(-1) <= rows.at(-1);
      if (matching) {
        if (sample.frame.retained !== pages.at(-1)) {
          pages.push(sample.frame.retained);
          advancedAt = stroke;
        }
        try {
          agree(sample);
          assert.ok(rows[0] <= covered + 1, 'new window skipped unloaded rows');
          assert.ok(rows.every((key, i) => key === rows[0] + i));
          covered = Math.max(covered, rows.at(-1));
        } catch (error) {
          firstBad ??= { stroke, message: error.message };
        }
      }
      const atEnd =
        sample.frame?.retained === sample.total && Number.parseInt(sample.row, 16) === sample.total;
      if (atEnd && sample.label?.includes('…'))
        firstBad ??= { stroke, message: 'returned End window still shows a pending seek' };
      if (sample.frame?.retained < sample.total && stroke - advancedAt === 14)
        firstBad ??= {
          stroke,
          message: 'no older page arrived during 14 consecutive End keydowns',
        };
      if ((before && firstBad?.stroke === stroke) || stroke === captureStroke) await capture();
      if (atEnd && matching && (!takesShots || !captureStroke || captured)) break;
    }
    if (held) await key('keyUp', false);
    await capture();
    const trigger = `${tab} ${width}px ${held ? 'held' : 'repeated'} End`;
    const outOfOrder = sample.replies.some((reply, i) => reply < sample.replies[i - 1]);
    console.log(
      JSON.stringify({
        trigger,
        stroke,
        pages,
        firstBad,
        covered,
        row: Number.parseInt(sample.row, 16),
        label: sample.label,
        grip: sample.topY,
        years: sample.years,
        outOfOrder,
        issues,
      }),
    );
    assert.deepEqual(issues, [], trigger);
    if (tab === 'activity')
      assert.ok(outOfOrder, 'expected a newer Activity reply to arrive first');
    assert.ok(sample.keysSent.every((e, i) => e.trusted && e.repeat === (held && i > 0)));
    assert.deepEqual(firstBad, undefined, trigger);
    assert.ok(pages.length >= 11 && sample.frame?.retained === sample.total, `${trigger} stalled`);
    assert.equal(covered, sample.total - 1, `${trigger} uncovered range`);
    assert.equal(Number.parseInt(sample.row, 16), sample.total, `${trigger} did not reach the end`);
    agree(sample);
    const box = await view.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -Math.round(box.height * 1.25));
    await page.waitForTimeout(275);
    const recovered = await measure(view);
    assert.notEqual(
      recovered.row,
      sample.row,
      `${trigger} cannot move after release (scroll ${sample.scroll} to ${recovered.scroll})`,
    );
    agree(recovered);
  } finally {
    await context.close();
  }
}

let browser;
const failures = [];
try {
  if (report) await mkdir(report, { recursive: true });
  browser = await chromium.launch({
    args: ['--no-sandbox'],
    ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
  });
  const scenarios = (only ?? tabs).flatMap((tab) =>
    [390, 1440].flatMap((width) => [true, false].map((held) => [tab, width, held])),
  );
  const run = async () => {
    let scenario = scenarios.shift();
    while (scenario) {
      try {
        await visit(browser, ...scenario);
      } catch (error) {
        failures.push(error);
        console.error(scenario.join(' '), error.message);
      }
      scenario = scenarios.shift();
    }
  };
  await Promise.all([run(), run()]);
  if (failures.length) throw new AggregateError(failures, 'End paging regression');
  console.log('ok rail End browser');
} finally {
  await browser?.close();
  server.kill();
}
