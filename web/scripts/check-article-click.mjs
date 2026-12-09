// Mock browser check (owner Post 195876, 2026-12-10): a press anywhere inside the item a thread tab already shows,
// an article or a note, never opens that item in another tab; pressing an item again from a list brings its tab to
// the front; links, hashtags and cards to other items still open them; a press that ends a text selection, or a
// double-click on a word in a list row, opens nothing. At 390 and 1440 wide, with a mouse and with touch.
// `--expect-duplicate` passes only when the old behaviour is still there (run it on the base to see the bug).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';

const here = new URL('..', import.meta.url).pathname;
process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? `${here}../tmp/temp`);
mkdirSync(process.env.TMPDIR, { recursive: true });
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const expectDuplicate = process.argv.includes('--expect-duplicate');
const TITLE = 'Morning walks with one lens';

/** Drag across the first words of `target`, so the press ends a selection. */
async function select(page, target) {
  const box = await target.boundingBox();
  assert.ok(box, 'selection target is drawn');
  const y = box.y + Math.min(box.height / 2, 10);
  await page.mouse.move(box.x + 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(box.width - 2, 160), y, { steps: 6 });
  await page.mouse.up();
  assert.ok(await page.evaluate(() => String(getSelection()).length > 0), 'words are selected');
}

async function run(browser, base, width, touch) {
  const tag = `${width}/${touch ? 'touch' : 'mouse'}:`;
  const ctx = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    hasTouch: touch,
    isMobile: touch && width === 390,
    locale: 'en-US',
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  try {
    await ctx.route('**/*', (route) =>
      route.request().url().startsWith(base)
        ? route.continue()
        : route.fulfill({ status: 204, body: '' }),
    );
    await ctx.routeWebSocket('**/*', (socket) => socket.close());
    await ctx.addInitScript(() => {
      localStorage.setItem('lkjstr:mock', '{"live":false}');
      localStorage.setItem('lkjstr:settings', '{"theme":"light","language":"en"}');
      localStorage.setItem(
        'lkjstr:layout:main',
        JSON.stringify({
          type: 'pane',
          id: 'read',
          tabs: ['articles', 'home'],
          active: 'articles',
        }),
      );
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base);
    const press = (target, position) =>
      touch ? target.tap({ position }) : target.click({ position });
    const tabs = (kind) => page.locator(`.tab[data-view^="${kind}"]`);
    const settle = () => page.waitForTimeout(150);
    /** A double-click on the first word of `target` selects that word and opens nothing. */
    const wordTwice = async (target, what) => {
      const before = await page.locator('.tab').count();
      await target.dblclick({ position: { x: 12, y: 8 } });
      await page.waitForTimeout(500); // past the wait for a second press
      const word = await page.evaluate(() => String(getSelection()).trim());
      assert.ok(
        word && !/\s/.test(word),
        `${tag} a double-click selects one word in ${what} (${word})`,
      );
      assert.equal(
        await page.locator('.tab').count(),
        before,
        `${tag} a double-click opened ${what}`,
      );
      await page.evaluate(() => getSelection().removeAllRanges());
    };

    // In the Articles list: a press that ends a selection opens nothing, a plain press opens the article once.
    const home = page.locator('.view[data-kind="articles"]:visible');
    const card = home.locator('.acard').filter({ hasText: TITLE }).first();
    await card.waitFor();
    if (!touch) {
      await select(page, card.locator('.asum'));
      await settle();
      assert.equal(await tabs('thread').count(), 0, `${tag} selecting in a card opens nothing`);
      await page.evaluate(() => getSelection().removeAllRanges());
      await wordTwice(card.locator('.asum'), 'an article card');
    }
    await press(card.locator('.atitle'));
    const view = page.locator('.view[data-kind="thread"]:visible');
    const focus = view.locator('.note.apage');
    await focus.locator('.aprose').waitFor();
    assert.equal(await tabs('thread').count(), 1, `${tag} the card opens the article`);
    // Pressed again from the list, the article's tab comes to the front; no second one opens.
    await tabs('articles').first().click();
    await press(card.locator('.atitle'));
    await page.locator('.tab.active[data-view^="thread"]').waitFor();
    assert.equal(await tabs('thread').count(), 1, `${tag} the card opened the article twice`);

    // Inside the open article: title, words, heading, list, quote, picture, table, code, rule, margins, meta.
    const hits = [
      ['title', focus.locator('.atop .atitle')],
      ['paragraph', focus.locator('.aprose > p').first()],
      ['emphasis', focus.locator('.aprose em').first()],
      ['heading', focus.locator('.aprose .ah').first()],
      ['list item', focus.locator('.aprose li').first()],
      ['quote', focus.locator('.aprose blockquote')],
      ['picture', focus.locator('.aprose .amedia')],
      ['table cell', focus.locator('.aprose td').first()],
      ['code', focus.locator('.aprose .apre')],
      ['rule', focus.locator('.aprose hr')],
      ['meta', focus.locator('.ameta')],
      ['body margin', focus.locator('.abody'), { x: 1, y: 1 }],
      ['row margin', focus, { x: 2, y: 2 }],
    ];
    let duplicates = 0;
    for (const [name, target, position] of hits) {
      const before = await tabs('thread').count();
      await target.scrollIntoViewIfNeeded();
      await press(target, position);
      await settle();
      const after = await tabs('thread').count();
      // A picture opens its viewer; Escape closes it (and would also close a tab just opened, so count first).
      if (name === 'picture') await page.keyboard.press('Escape');
      if (after > before) {
        // Escape closes the copy just opened and brings back the article it was opened from.
        duplicates++;
        await page.keyboard.press('Escape');
        await page.waitForFunction(
          (n) => document.querySelectorAll('.tab[data-view^="thread"]').length === n,
          before,
        );
      }
      if (!expectDuplicate)
        assert.equal(after, before, `${tag} pressing the ${name} opened the article again`);
    }
    if (expectDuplicate) {
      assert.ok(duplicates > 0, `${tag} the base was expected to open a duplicate`);
      return;
    }
    if (!touch) {
      await select(page, focus.locator('.aprose > p').first());
      await settle();
      assert.equal(
        await tabs('thread').count(),
        1,
        `${tag} selecting in the article opens nothing`,
      );
      await page.evaluate(() => getSelection().removeAllRanges());
    }
    // A hashtag in the article is another place and still opens.
    const hashtag = focus.locator('.aprose a, .aprose button').filter({ hasText: '#photography' });
    await hashtag.scrollIntoViewIfNeeded();
    await press(hashtag);
    await page.locator('.tab.active[data-view^="hashtag"]').waitFor();
    assert.equal(await tabs('thread').count(), 1, `${tag} the hashtag opened no thread`);

    // A note's own thread behaves the same: its words open nothing more.
    await tabs('home').first().click();
    const note = page
      .locator('.view[data-kind="home"]:visible .note:not(.apage)')
      .filter({ has: page.locator('.text') })
      .first();
    if (!touch) await wordTwice(note.locator('.text').first(), 'a note row');
    const threads = (await tabs('thread').count()) + 1;
    await press(note.locator('.text').first());
    await page.locator('.tab.active[data-view^="thread"]').waitFor();
    assert.equal(await tabs('thread').count(), threads, `${tag} a note's words open its thread`);
    await tabs('home').first().click();
    await press(note.locator('.text').first());
    await page.locator('.tab.active[data-view^="thread"]').waitFor();
    assert.equal(await tabs('thread').count(), threads, `${tag} the note opened twice`);
    const noteFocus = page.locator('.view[data-kind="thread"]:visible .note.th-focus');
    await noteFocus.locator('.text').first().waitFor();
    for (const [name, target, position] of [
      ['words', noteFocus.locator('.text').first()],
      ['margin', noteFocus, { x: 2, y: 2 }],
    ]) {
      await press(target, position);
      await settle();
      assert.equal(
        await tabs('thread').count(),
        threads,
        `${tag} pressing a note's ${name} opened it again`,
      );
    }
    assert.deepEqual(errors, [], `${tag} page errors`);
  } finally {
    await ctx.close();
  }
}

const server = spawn(
  process.execPath,
  [`${here}scripts/serve.ts`, '--port=0', '--test-relay=ws://127.0.0.1:1'],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
let browser;
try {
  const base = await new Promise((done, fail) => {
    server.stdout.once('data', (d) => done(String(d).trim()));
    server.once('error', fail);
    server.once('exit', (code) => fail(new Error(`server exited ${code}`)));
  });
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  for (const width of [390, 1440])
    for (const touch of [false, true]) await run(browser, base, width, touch);
} finally {
  await browser?.close();
  server.kill();
}
console.log(`ok check article click${expectDuplicate ? ' (duplicate seen on base)' : ''}`);
