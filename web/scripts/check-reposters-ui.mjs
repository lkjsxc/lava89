// Exercise the built UI and mock Worker with local fixtures.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { REPOSTER_FIXTURES } from '../src/engine/mock/fixtures-reposters.ts';
import { idOf } from '../src/engine/mock/world.ts';
import { browserTmp } from './browser-tmp.ts';

const fixturesOnly = process.argv.includes('--fixtures-only');
const aoi = '高橋 葵';
const many = [
  'Alexandria Rose with a deliberately very long display name',
  ...Array.from({ length: 64 }, (_, i) => `Reposter ${i + 2}`),
];
const reposterCases = [
  // Nothing counted, nothing to open: the empty answer is covered by tests/reposters-ui.test.ts.
  { fixture: 'empty', total: 0, authors: [] },
  { fixture: 'one', total: 1, authors: [aoi] },
  { fixture: 'many', total: 66, authors: many },
  { fixture: 'generic', total: 1, authors: [aoi] },
];
const threadPath = (n) => `/n/note1${idOf(n).slice(0, 58)}`;
const noteIn = (page, view, n) =>
  page.locator(`.view[data-kind="${view}"]:visible .note[data-note="${idOf(n)}"]`);
// Who reacted and reposted (owner Post 346460): the chip row's disclosure opens the reposters as reactors are seen.
const disclosure = (note) => note.locator(':scope .chips > button.reactors-toggle');
const repostCount = (note) => note.locator('.acts > .a-repost > span');
const attribution = (note) =>
  note.locator(':scope > .ctx').filter({ has: note.page().locator('.rdid') });
const reposterTrigger = (note, from) =>
  from === 'attribution' ? attribution(note).locator('button.repost-line') : disclosure(note);

// Every row has a face, a name and a time inside the panel, and nothing pushes the page sideways.
async function assertRows(panel, total) {
  if (!total) return;
  const fit = await panel.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const rows = [...el.querySelectorAll('.rgroup.reposts .ractor')];
    const inside = (n) => {
      const r = n.getBoundingClientRect();
      return r.width > 0 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5;
    };
    return {
      rows: rows.length,
      parts: rows.every((row) =>
        // The person's own controls too: a phone row with a full date wraps them instead of cutting them off.
        ['.avb', '.name', '.ractor-at', '.actx'].every(
          (sel) => row.querySelector(sel) && inside(row.querySelector(sel)),
        ),
      ),
      overflow:
        el.scrollWidth > el.clientWidth || document.documentElement.scrollWidth > innerWidth,
      times: rows.every((row) => row.querySelector('.ractor-at').textContent.trim() !== ''),
    };
  });
  assert.equal(fit.rows, total);
  assert.ok(fit.parts, 'face, name, time and controls sit inside the panel');
  assert.ok(fit.times, 'every row shows a time');
  assert.ok(!fit.overflow, 'no horizontal overflow');
}

async function openReposters(note, from, activate, expected) {
  await note.waitFor();
  const trigger = reposterTrigger(note, from);
  assert.equal(await trigger.count(), 1, `${from} needs a reposter disclosure trigger`);
  const id = await trigger.getAttribute('aria-controls');
  assert.ok(id, 'trigger identifies the disclosure');
  await activate(trigger);
  const panel = note.page().locator(`[id=${JSON.stringify(id)}]`);
  await panel.waitFor();
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true');

  const authors = panel.locator('.rgroup.reposts .ractor .name');
  const label = from === 'attribution' ? 'More reposts' : 'More people';
  const more = panel.getByRole('button', { name: label, exact: true });
  if (expected.length) {
    const last = authors.nth(expected.length - 1);
    for (let page = 0; page < expected.length; page++) {
      await last.or(more).first().waitFor();
      if (await last.isVisible()) break;
      await activate(more);
    }
  } else await panel.locator('[data-state="empty"]').waitFor();
  assert.deepEqual(
    (await authors.allTextContents()).map((name) => name.trim()),
    expected,
  );
  await assertRows(panel, expected.length);
  await activate(trigger);
  await panel.waitFor({ state: 'hidden' });
}

async function openPage(browser, base, width, stress = false) {
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    hasTouch: width === 390,
    isMobile: width === 390,
    locale: 'en-US',
    serviceWorkers: 'block',
  });
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
  );
  await context.routeWebSocket('**/*', (socket) => socket.close());
  await context.addInitScript((stress) => {
    localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false, stress }));
    const layout = JSON.stringify({ type: 'pane', id: 'prep', tabs: ['search'], active: 'search' });
    localStorage.setItem('lkjstr:layout:main', layout);
  }, stress);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  return page;
}

async function thread(page, base, n) {
  await page.goto(`${base}${threadPath(n)}`);
  const note = noteIn(page, 'thread', n);
  await note.waitFor();
  return note;
}

const failures = [];
async function check(label, run) {
  try {
    await run();
    console.log(`ok ${label}`);
  } catch (error) {
    failures.push(label);
    console.error(`FAIL ${label}\n${error}`);
  }
}

// The details that hover shows open by a tap or click on the emoji too, without running the mark's own press.
async function verifyDetails(page, base, width) {
  const touch = width === 390;
  const press = (el) => (touch ? el.tap() : el.click());
  const away = async () =>
    touch
      ? page.locator('.view[data-kind="thread"]:visible textarea').tap()
      : page.keyboard.press('Escape');
  const note = () => noteIn(page, 'thread', 1);
  const pien = () =>
    note()
      .locator('button.rchip[data-emoji=":pien:"]')
      .filter({ has: page.locator('img.emo[data-emoji-set="くらし"]') });
  await check(`${width} custom chip picture opens details and keeps the reaction`, async () => {
    await thread(page, base, 1);
    const chip = pien();
    const count = await chip.innerText();
    await press(chip.locator('img.emo'));
    const peek = page.locator('.epeek.collecting');
    await peek.waitFor();
    assert.equal((await peek.locator('.ename').innerText()).trim(), ':pien:');
    assert.equal(await chip.getAttribute('aria-pressed'), 'false');
    await press(chip.locator('img.emo')); // the same picture again closes it
    await peek.waitFor({ state: 'hidden' });
    await press(chip.locator('img.emo'));
    await peek.waitFor();
    await away();
    await peek.waitFor({ state: 'hidden' });
    assert.equal(await chip.getAttribute('aria-pressed'), 'false');
    assert.equal(await chip.innerText(), count);
  });
  await check(`${width} the count of a chip is the reaction, not the details`, async () => {
    const chip = pien();
    await press(chip.locator('span').last());
    assert.equal(await page.locator('.epeek').count(), 0);
  });
  await check(`${width} Unicode chip picture opens its name`, async () => {
    const chip = note()
      .locator('button.rchip')
      .filter({ has: page.locator('.uemo') })
      .first();
    await press(chip.locator('.uemo').first());
    const peek = page.locator('.epeek');
    await peek.waitFor();
    assert.ok((await peek.innerText()).trim().length > 0);
    await away();
    await peek.waitFor({ state: 'hidden' });
  });
  await check(`${width} reactor marks open details by tap and by Enter`, async () => {
    await note().locator('.reactors-toggle').waitFor();
    if (await note().locator('.rpanel').isHidden()) await press(note().locator('.reactors-toggle'));
    const mark = note().locator('.rpanel .rgmark img.emo').first();
    await mark.waitFor();
    await press(mark);
    const peek = page.locator('.epeek');
    await peek.waitFor();
    await away();
    await peek.waitFor({ state: 'hidden' });
    await mark.focus();
    await page.keyboard.press('Enter');
    await peek.waitFor();
    await page.keyboard.press('Escape');
    await peek.waitFor({ state: 'hidden' });
  });
}

async function verifyViewport(browser, base, width) {
  const activate = width === 390 ? (el) => el.tap() : (el) => el.press('Enter');
  const page = await openPage(browser, base, width);
  try {
    await page.goto(base);
    const search = page.locator('.view[data-kind="search"]:visible').getByRole('searchbox');
    await search.fill('Reposter fixture');
    await search.press('Enter');
    for (const { fixture, total, authors } of reposterCases) {
      const n = REPOSTER_FIXTURES[fixture];
      // The generic event is filtered out of Search by the mock; its thread still draws actions.
      const note = fixture === 'generic' ? await thread(page, base, n) : noteIn(page, 'search', n);
      if (fixturesOnly) {
        await check(`${width} fixture ${fixture}`, async () => {
          await note.locator('.acts').waitFor();
          assert.equal((await repostCount(note).innerText()).trim(), total ? String(total) : '');
          assert.equal(await disclosure(note).count(), total ? 1 : 0);
          // No reaction chips beside it: the disclosure names whose list it opens.
          if (total) assert.equal((await disclosure(note).innerText()).trim(), 'Reposted by');
          assert.equal(
            await attribution(note).count(),
            Number(fixture === 'one' || fixture === 'many'),
          );
        });
        continue;
      }
      if (!total) {
        await check(`${width} ${fixture} has no door`, async () => {
          assert.equal(await disclosure(note).count(), 0);
          assert.equal(await attribution(note).count(), 0);
        });
        continue;
      }
      await check(`${width} ${fixture} by the disclosure`, () =>
        openReposters(note, 'disclosure', activate, authors),
      );
      if (fixture === 'one' || fixture === 'many')
        await check(`${width} ${fixture} by attribution`, () =>
          openReposters(note, 'attribution', activate, authors),
        );
    }

    for (const [label, n, count, reposts] of [
      ['single', 1000, 1, 0],
      ['mixed', 1, 30, 5],
    ]) {
      await check(`${width} ${label} reactions`, async () => {
        const note = await thread(page, base, n);
        await activate(note.locator('.reactors-toggle'));
        const actors = note.locator('.rpanel .rgroup:not(.reposts) .ractor');
        await actors.nth(count - 1).waitFor();
        assert.equal(await actors.count(), count);
        // A reposted note's reposters lead the same panel, as one group under the repost mark.
        const reposters = note.locator('.rpanel .rgroup.reposts .ractor');
        if (reposts) await reposters.nth(reposts - 1).waitFor();
        assert.equal(await reposters.count(), reposts);
        if (reposts)
          assert.ok(
            await note
              .locator('.rpanel > .rgroup')
              .first()
              .evaluate((g) => g.matches('.reposts')),
          );
      });
    }
    if (!fixturesOnly) await verifyDetails(page, base, width);
  } finally {
    await page.context().close();
  }

  await check(`${width} stress reactions`, async () => {
    const stress = await openPage(browser, base, width, true);
    try {
      const note = await thread(stress, base, 7300);
      await activate(note.locator('.reactors-toggle'));
      await note
        .locator('.rpanel .ractor .name')
        .filter({ hasText: '高橋葵（写真と散歩' })
        .first()
        .waitFor();
    } finally {
      await stress.context().close();
    }
  });
}

process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? tmpdir());
const server = spawn(
  process.execPath,
  [
    fileURLToPath(new URL('./serve.ts', import.meta.url)),
    '--port=0',
    '--test-relay=ws://127.0.0.1:1',
  ],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
const exited = once(server, 'close');
let browser;
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([data]) => String(data).trim()),
    exited.then(([code]) => assert.fail(`mock server exited ${code}`)),
  ]);
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: ['--no-sandbox'],
  });
  for (const width of [390, 1440]) await verifyViewport(browser, base, width);
} finally {
  try {
    await browser?.close();
  } finally {
    if (server.exitCode === null) server.kill();
    await exited;
  }
}
assert.deepEqual(failures, []);
console.log('ok check reposters UI');
