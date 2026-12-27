// Real Worker and isolated loopback relay, Chromium at 390 and 1440. Three owner-visible rules:
// 1. nothing floats a date and time beside the scrollbar or the rail (docs/interface-time.md C1);
// 2. the build's version and commit are one press away, also before the engine and when it cannot load;
// 3. a cancelled signature is said once in Post, and a Japanese status leaves no syllable alone on a line.
// VISUAL_1205_SHOTS=<dir> runs every theme and language and saves the stills a sheet is made from.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { configureAccount, expect, openContext, startRelay } from './react-now-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const dist = resolve(process.env.LKJSTR_SMOKE_DIST ?? join(repo, 'dist'));
const shots = process.env.VISUAL_1205_SHOTS;
const pane = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
const compose = '.view[data-kind="compose"]:visible';
const home = '.view[data-kind="home"]:visible';
const BUILD = /^\d+\.\d+\.\d+ \([0-9a-f]{7,40}\)$/;
const views = shots
  ? [390, 1440].flatMap((width) =>
      ['light', 'dark'].flatMap((theme) => ['en', 'ja'].map((lang) => ({ width, theme, lang }))),
    )
  : [
      { width: 390, theme: 'dark', lang: 'ja' },
      { width: 1440, theme: 'light', lang: 'en' },
    ];
const WORDS = {
  en: {
    cancelled: 'Not sent. If your extension is still asking, dismiss it there.',
    unconfirmed: 'No relay has confirmed it yet.',
    about: 'About lava89',
    ready: /^Ready: .+, protocol \d+$/,
    failed: 'lava89 could not start.',
  },
  ja: {
    cancelled: '送信していません。拡張機能に確認が残っていれば、そちらで閉じてください。',
    unconfirmed: 'まだどのリレーからも受け取りの確認がありません。',
    about: 'lava89 について',
    ready: /^準備完了: .+（プロトコル \d+）$/,
    failed: 'lava89 を起動できませんでした。',
  },
};

function signer() {
  const key = schnorr.utils.randomSecretKey();
  const pubkey = Buffer.from(schnorr.getPublicKey(key)).toString('hex');
  return {
    pubkey,
    sign({ kind, content, tags, created_at }) {
      const id = createHash('sha256')
        .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
        .digest('hex');
      const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex');
      return { id, pubkey, kind, content, tags, created_at, sig };
    },
  };
}

/** How many characters stand on each drawn line of `selector`'s text. */
const lines = (page, selector, text) =>
  page
    .locator(selector)
    .first()
    .evaluate((el, text) => {
      const before = el.textContent;
      if (text) el.textContent = text;
      const node = el.firstChild;
      const range = document.createRange();
      const counts = [];
      let top;
      for (let i = 0; i < node.length; i++) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const y = Math.round(range.getBoundingClientRect().top);
        if (y === top) counts[counts.length - 1]++;
        else counts.push(1), (top = y);
      }
      if (text) el.textContent = before;
      return counts;
    }, text);

async function run(browser, { width, theme, lang }) {
  const label = `${width}-${theme}-${lang}`;
  const words = WORDS[lang];
  const body = lang === 'ja' ? 'ローカルリレーへの投稿テスト' : 'A post to the local test relay';
  const held = new Map();
  const fixture = await startRelay(repo, dist, { onPublish: ({ reply }) => reply(true) });
  const account = signer();
  const now = Math.floor(Date.now() / 1000);
  fixture.add(
    account.sign({
      kind: 10002,
      content: '',
      tags: [['r', fixture.relayUrl]],
      created_at: now - 5,
    }),
  );
  // Enough dated notes over a day for the rail to draw its calendar marks and for the list to scroll.
  for (let i = 0; i < 48; i++)
    fixture.add(
      account.sign({
        kind: 1,
        content: i
          ? `Timeline fixture ${i}\nA second line gives the row some height.`
          : 'Local timeline fixture',
        tags: [],
        created_at: now - 4 - i * 1800,
      }),
    );
  const layout = {
    type: 'split',
    dir: width === 390 ? 'col' : 'row',
    id: 'visual',
    children: [pane('timeline', ['home']), pane('editor', ['compose'])],
    sizes: [0.5, 0.5],
  };
  let context;
  try {
    context = await openContext(browser, {
      ...fixture,
      width,
      theme,
      locale: lang === 'ja' ? 'ja-JP' : 'en-US',
    });
    await configureAccount(
      context,
      { pubkey: account.pubkey, relayUrl: fixture.relayUrl, layout },
      (event) =>
        event.kind === 1 && event.content.startsWith(body)
          ? new Promise((done) => held.set(event.content, () => done(account.sign(event))))
          : account.sign(event),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(18_000);
    const shot = async (name, target = page) =>
      shots && target.screenshot({ path: join(shots, `${name}-${label}.png`) });
    await page.goto(fixture.base);
    await page.locator('.acct.out').click();
    await page.locator('[data-f="extension"]:visible').click();
    await page.locator('.acct:not(.out)').waitFor();
    const feed = page.locator(home);
    await feed.getByText('Local timeline fixture').waitFor();

    // 1. No floating time: a wheel, then a held rail. The marks and the grip are what is left.
    const boxes = () => page.locator('.scrub').count();
    const rail = feed.locator('.time-rail:not([hidden])');
    await rail.locator('.time-marks .time-year').first().waitFor();
    const area = await feed.boundingBox();
    // A reader's own scroll: a wheel where there is one, and a scrolling key.
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    await page.mouse.wheel(0, 300);
    await feed.focus();
    await page.keyboard.press('PageDown');
    await page.waitForFunction((el) => el.scrollTop > 0, await feed.elementHandle());
    assert.equal(await boxes(), 0, `${label}: a wheel floats no time`);
    const track = await rail.boundingBox();
    const x = track.x + track.width - 8;
    await page.mouse.move(x, track.y + track.height * 0.3);
    await rail.locator('.time-hover:not([hidden])').waitFor();
    assert.equal(await boxes(), 0, `${label}: a hover floats no time`);
    await page.mouse.down();
    await page.mouse.move(x, track.y + track.height * 0.55, { steps: 5 });
    await feed.locator('.time-rail.held').waitFor();
    assert.equal(await boxes(), 0, `${label}: a held rail floats no time`);
    assert.ok((await rail.locator('.time-marks .time-label').count()) > 0, `${label}: marks stay`);
    await shot('rail');
    await page.mouse.up();
    await feed.locator('.time-rail.held').waitFor({ state: 'detached' });
    await feed.focus();
    await page.keyboard.press('Home');
    await feed.getByText('Local timeline fixture').waitFor();
    assert.equal(await boxes(), 0, `${label}: a key jump floats no time`);
    await page.mouse.move(area.x + 20, area.y + 20);

    // 3. A cancelled signature is said once in Post: on the kept draft, beside its Retry.
    const post = page.locator(compose);
    const title = `${body} 1`;
    await post.locator('textarea').fill(title);
    await post.locator('.cbar .primary').click();
    const release = await expect.find(() => held.get(title));
    const draft = post.locator('.cdraft').filter({ hasText: title });
    await draft.locator('.signer-cancel').click();
    await draft.and(post.locator('[data-phase="failed"]')).waitFor();
    release();
    assert.equal(
      await post.getByText(words.cancelled, { exact: true }).count(),
      1,
      `${label}: said once`,
    );
    assert.equal(await draft.getByText(words.cancelled, { exact: true }).count(), 1);
    await shot('signer');
    await page // a phone closes the tab in front at the bar's end
      .locator(
        '.tab[data-view="compose"] button.x, .pane:has(.tab.active[data-view="compose"]) > .strip > .edge-x',
      )
      .filter({ visible: true })
      .click();
    await post.waitFor({ state: 'hidden' });
    const status = `${home} .note .post-recovery > span`;
    await page.locator(status).first().waitFor();
    // The kept row can stand above the place being read: bring it into the still.
    await page.locator(status).first().scrollIntoViewIfNeeded();
    // The same row at this width with the line the lead saw break as "ん。": no line of one or two characters.
    for (const text of [undefined, words.unconfirmed]) {
      const counts = await lines(page, status, text);
      assert.ok(
        counts.length === 1 || Math.min(...counts) > 3,
        `${label}: a status line is left with a syllable: ${JSON.stringify(counts)}`,
      );
    }
    await shot('closed');

    // 2. The version: in the brand menu without opening anything, then whole in Settings.
    await page.locator('.brand').click();
    const item = page.locator('.menu button').filter({ hasText: words.about });
    const said = (await item.locator('.msub').textContent()).trim();
    assert.match(said, BUILD, `${label}: the menu names the build`);
    await shot('menu');
    await item.click();
    const entry = page.locator('.view[data-kind="settings"]:visible .sitem[data-entry="about"]');
    await entry.waitFor();
    assert.equal((await entry.locator('.about-build').textContent()).trim(), said);
    await page.waitForFunction(
      ([selector, source]) =>
        new RegExp(source).test(document.querySelector(selector)?.textContent ?? ''),
      ['.view[data-kind="settings"] .about-engine', words.ready.source],
    );
    // Opened for this entry, Settings seats it in view even as the lists above it arrive.
    await page.waitForFunction(
      (el) => {
        const inside = el.closest('.view').getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return box.top >= inside.top - 1 && box.bottom <= inside.bottom + 1;
      },
      await entry.elementHandle(),
    );
    const fit = await entry.evaluate((el) => {
      const view = el.closest('.view');
      const box = el.getBoundingClientRect();
      const inside = view.getBoundingClientRect();
      return {
        overflow: view.scrollWidth - view.clientWidth,
        visible: box.top >= inside.top - 1 && box.bottom <= inside.bottom + 1,
        clipped: [...el.querySelectorAll('dd, button')].filter(
          (n) => n.scrollWidth > n.clientWidth + 1,
        ).length,
      };
    });
    assert.deepEqual(
      fit,
      { overflow: 0, visible: true, clipped: 0 },
      `${label}: About fits its tile`,
    );
    await shot('about');

    // The engine cannot be loaded at all: the page still says which build it is.
    const lost = await context.newPage();
    await lost.route('**/*.js', (route) => {
      const name = new URL(route.request().url()).pathname;
      return name.startsWith('/engine') ? route.abort() : route.fallback();
    });
    await lost.goto(fixture.base);
    const panel = lost.locator('.boot-failed');
    await panel.waitFor();
    assert.equal((await panel.locator('h1').textContent()).trim(), words.failed);
    assert.equal((await panel.locator('.boot-build').textContent()).trim(), `lava89 ${said}`);
    await shot('boot', lost);
    console.log(`ok visual 1205 ${label} ${said}`);
  } catch (cause) {
    if (shots)
      for (const [i, open] of (context?.pages() ?? []).entries())
        await open
          .screenshot({ path: join(shots, `failed-${label}-${i}.png`) })
          .catch(() => undefined);
    throw cause;
  } finally {
    await context?.close();
    await fixture.close();
  }
}

if (shots) await mkdir(shots, { recursive: true });
const browser = await chromium.launch({
  args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
try {
  for (const view of views) await run(browser, view);
} finally {
  await browser.close();
}
