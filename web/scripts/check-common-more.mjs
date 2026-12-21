// Run against the built UI. Hold only the two finite activity requests at the Worker boundary.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { idOf } from '../src/engine/mock/world.ts';
import { browserTmp } from './browser-tmp.ts';
import { checkPage, draftDate, fixtures, rows } from './common-more-fixtures.mjs';

const arg = (name) => process.argv.find((s) => s.startsWith(`--${name}=`))?.slice(name.length + 3);
const out = arg('out');

async function disclosure(
  page,
  base,
  width,
  { kind, note: number, limit, door, panel: selector, more, loading, actor },
) {
  const id = idOf(number);
  if (kind === 'reposters') {
    await page.goto(base);
    const search = page.locator('.view[data-kind="search"]:visible').getByRole('searchbox');
    await search.fill('Reposter fixture: many');
    await search.press('Enter');
  } else await page.goto(`${base}/n/note1${id.slice(0, 58)}`);

  const note = page.locator(`.view:visible .note[data-note="${id}"]`);
  const trigger = note.locator(door);
  const panel = note.locator(selector);
  const moreButton = panel.locator(more);
  const loadingLine = panel.locator(loading).filter({ hasText: /^Loading…$/ });
  const actors = panel.locator(actor);
  const press = async (el) => {
    if (width === 390) {
      // A moved control intentionally ignores touch presses for the first 400 ms.
      await page.waitForTimeout(450);
      await el.tap();
    } else await el.click();
  };
  const shot = async (phase) => {
    if (out)
      await panel.screenshot({
        path: join(out, `${kind}-${width}-${phase}.png`),
        animations: 'disabled',
      });
  };
  // One disclosure opens a list per thing the note counts: the other list's watches settle empty, and the index
  // counts this kind's watches only.
  const watch = async (index, offset, fetch) => {
    const js = await page.waitForFunction(
      ({ i, k }) => {
        const fixture = window.activityFixture;
        fixture.answered ??= new Set();
        for (const w of fixture.watches)
          if (w.query.kind !== k && !fixture.answered.has(w.req)) {
            fixture.answered.add(w.req);
            fixture.reply(w.req, { pending: false, next: null, rows: [] });
          }
        return fixture.watches.filter((w) => w.query.kind === k)[i];
      },
      { i: index, k: kind },
    );
    const { req, query } = await js.jsonValue();
    assert.deepEqual(
      {
        kind: query.kind,
        id: query.id,
        offset: query.offset,
        limit: query.limit,
        fetch: query.fetch,
      },
      { kind, id, offset, limit, fetch },
    );
    return req;
  };
  const closed = (req) =>
    page.waitForFunction((r) => window.activityFixture.closed.includes(r), req);
  const reply = (req, pending, next, ...names) =>
    page.evaluate(({ id, ...reply }) => window.activityFixture.reply(id, reply), {
      id: req,
      pending,
      next,
      rows: rows(kind, ...names),
    });
  const names = async (...expected) =>
    assert.deepEqual(
      (await actors.allTextContents()).map((s) => s.trim()),
      expected,
    );
  const scrollAway = () =>
    note.evaluate((el) => {
      let tail = document.getElementById('activity-fixture-tail');
      if (!tail) {
        tail = document.createElement('div');
        tail.id = 'activity-fixture-tail';
        tail.style.height = '200vh';
        el.after(tail);
      }
      tail.scrollIntoView({ behavior: 'instant', block: 'end' });
    });

  await trigger.waitFor();
  await trigger.evaluate((el) => el.scrollIntoView({ behavior: 'instant', block: 'center' }));
  assert.equal(await page.evaluate(() => window.activityFixture.watches.length), 0);
  await press(trigger);
  const initial = await watch(0, 0, true);
  await loadingLine.waitFor();
  await reply(initial, true, limit, 'Provisional');
  await names('Provisional');
  assert.ok(await loadingLine.isVisible());
  assert.equal(await moreButton.count(), 0);
  assert.equal(
    await page.evaluate((r) => window.activityFixture.closed.includes(r), initial),
    false,
  );
  await shot('provisional');
  await reply(initial, false, limit, 'First');
  await closed(initial);
  await names('First');
  await loadingLine.waitFor({ state: 'hidden' });
  await shot('settled');

  await press(moreButton);
  const second = await watch(1, limit, false);
  await reply(second, false, null, ...(kind === 'reposters' ? ['First', 'Second'] : ['Second']));
  await closed(second);
  await names('First', 'Second');
  if (kind === 'reactors') assert.equal(await panel.locator('.rgroup').count(), 1);
  assert.equal(await moreButton.count(), 0);
  await shot('paged');
  await press(trigger);
  await panel.waitFor({ state: 'hidden' });

  // Reopen, then scroll the live disclosure outside the viewport before any answer.
  await press(trigger);
  const away = await watch(2, 0, true);
  await loadingLine.waitFor();
  await scrollAway();
  await closed(away);
  await reply(away, false, null, 'Stale');
  await names();
  await (kind === 'reactors' ? trigger : panel).scrollIntoViewIfNeeded();
  const back = await watch(3, 0, false);
  await reply(back, false, null, 'Restored');
  await closed(back);
  await names('Restored');

  await press(trigger);
  await press(trigger);
  const collapsed = await watch(4, 0, true);
  await press(trigger);
  await closed(collapsed);
  await panel.waitFor({ state: 'hidden' });

  await press(trigger);
  const partial = await watch(5, 0, true);
  await reply(partial, true, limit, 'Retained');
  await names('Retained');
  await scrollAway();
  await closed(partial);
  await reply(partial, false, null, 'Stale');
  await trigger.scrollIntoViewIfNeeded();
  await names('Retained');
  await press(trigger);
  await panel.waitFor({ state: 'hidden' });

  const state = await page.evaluate(() => ({
    sent: window.activityFixture.watches.map((m) => m.req),
    closed: window.activityFixture.closed,
  }));
  assert.deepEqual([...state.closed].sort(), [...state.sent].sort());
}

if (out) await mkdir(out, { recursive: true });
process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? tmpdir());
const server = spawn(
  process.execPath,
  [
    fileURLToPath(new URL('./serve.ts', import.meta.url)),
    '--port=0',
    '--test-relay=ws://127.0.0.1:1',
    ...(arg('dist') ? [`--dist=${arg('dist')}`] : []),
  ],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
const exited = once(server, 'close');
let browser;
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([value]) => String(value).trim()),
    exited.then(([code]) => assert.fail(`local server exited ${code}`)),
  ]);
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: ['--no-sandbox'],
  });
  for (const width of [390, 1440]) {
    if (!process.argv.includes('--disclosures-only')) {
      for (const lang of ['en', 'ja']) await draftDate(browser, base, width, lang);
    }
    for (const fixture of fixtures) {
      await checkPage(browser, base, width, { lang: 'en', tab: 'search' }, (page) =>
        disclosure(page, base, width, fixture),
      );
    }
  }
} finally {
  try {
    await browser?.close();
  } finally {
    if (server.exitCode === null) server.kill();
    await exited;
  }
}
console.log('ok check common more');
