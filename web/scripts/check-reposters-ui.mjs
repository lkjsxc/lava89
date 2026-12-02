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
  { fixture: 'empty', total: 0, authors: [] },
  { fixture: 'one', total: 1, authors: [aoi] },
  { fixture: 'many', total: 66, authors: many },
  { fixture: 'generic', total: 1, authors: [aoi] },
];
const threadPath = (n) => `/n/note1${idOf(n).slice(0, 58)}`;
const noteIn = (page, view, n) =>
  page.locator(`.view[data-kind="${view}"]:visible .note[data-note="${idOf(n)}"]`);
const repostAction = (note) => note.locator('.acts > button.a-repost');
const attribution = (note) =>
  note.locator(':scope > .ctx').filter({ has: note.page().locator('.rdid') });

// TODO(Claude): fit these locators to the shipped controls. Use the stable
// accessible relationship between each trigger and the disclosure it opens.
function reposterTrigger(note, from) {
  const linked = 'button[aria-expanded][aria-controls]';
  return from === 'attribution'
    ? attribution(note).and(note.page().locator(linked)).or(attribution(note).locator(linked))
    : repostAction(note).and(note.page().locator(linked));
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

  // TODO(Claude): bind actor, settled empty and pagination locators to the shipped disclosure.
  const authors = panel.locator('.name');
  const more = panel.getByRole('button', { name: 'More', exact: true });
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
  // TODO(Claude): add layout assertions for the name, face and time at both widths here.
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
          assert.equal((await repostAction(note).innerText()).trim(), total ? String(total) : '');
          assert.equal(
            await attribution(note).count(),
            Number(fixture === 'one' || fixture === 'many'),
          );
          assert.equal(await note.locator('.reactors-toggle').count(), 0);
        });
        continue;
      }
      await check(`${width} ${fixture} by count`, () =>
        openReposters(note, 'count', activate, authors),
      );
      if (fixture === 'one' || fixture === 'many')
        await check(`${width} ${fixture} by attribution`, () =>
          openReposters(note, 'attribution', activate, authors),
        );
    }

    for (const [label, n, count] of [
      ['single', 1000, 1],
      ['mixed', 1, 30],
    ]) {
      await check(`${width} ${label} reactions`, async () => {
        const note = await thread(page, base, n);
        await activate(note.locator('.reactors-toggle'));
        const actors = note.locator('.rpanel .ractor');
        await actors.nth(count - 1).waitFor();
        assert.equal(await actors.count(), count);
      });
    }
    if (!fixturesOnly)
      await check(`${width} custom reaction detail without a toggle`, async () => {
        const note = noteIn(page, 'thread', 1);
        const chip = note.locator('button.rchip[data-emoji=":pien:"]').filter({
          has: page.locator('img.emo[data-emoji-set="くらし"]'),
        });
        const count = await chip.innerText();
        // TODO(Claude): bind this to the shipped details-only target for this chip.
        const details = chip.locator('img.emo');
        await activate(details);
        assert.equal(await chip.getAttribute('aria-pressed'), 'false');
        const peek = page.locator('.epeek.collecting');
        await peek.waitFor();
        assert.equal((await peek.locator('.ename').innerText()).trim(), ':pien:');
        if (width === 390) await page.locator('.view[data-kind="thread"]:visible textarea').tap();
        else await page.keyboard.press('Escape');
        await peek.waitFor({ state: 'hidden' });
        assert.equal(await chip.getAttribute('aria-pressed'), 'false');
        assert.equal(await chip.innerText(), count);
      });
    // TODO(Claude): extend the data checks to Unicode, act marks and every detail
    // trigger listed in the handoff, including dismissal and preservation of the parent action.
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
