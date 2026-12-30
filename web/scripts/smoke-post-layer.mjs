// Phone Post (owner, 2026-12-02): pressing the collapsed Post opens the composer as a full-screen layer; it closes after a
// publish and keeps the draft when closed; its action bar stays at the bottom of the visible viewport (a keyboard-reduced
// visualViewport) while the text scrolls; a short wide Post tile keeps its Post button reachable; Pin asks first; and
// several actors read "Alice and N others" (en) / 「alice ほか N人」 (ja). Set LAVA89_POST_SHOTS=dir for captures.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const shots = process.env.LAVA89_POST_SHOTS;
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const server = spawn(process.execPath, [
  fileURLToPath(new URL('./serve.ts', import.meta.url)),
  '--port=0',
  '--test-relay=ws://127.0.0.1:1',
]);
const LONG = Array.from({ length: 14 }, (_, i) => `Line ${i + 1} of a longer note.`).join('\n');
const WORDS = {
  en: {
    more: /^and (\d+) others?$/,
    mark: (n) => `+${n}`,
    reposted: 'reposted',
    pin: 'Pin this note to your profile?',
    cancel: 'Cancel',
  },
  ja: {
    more: /^ら(\d+)人$/,
    mark: (n) => `+${n - 1}`,
    reposted: 'がリポスト',
    pin: 'このノートをプロフィールにピン留めしますか？',
    cancel: 'キャンセル',
  },
};

const box = (page, sel) =>
  page
    .locator(sel)
    .first()
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, r: r.right };
    });
async function open(browser, base, lang, viewport, phone) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    isMobile: phone,
    hasTouch: phone,
    locale: lang === 'ja' ? 'ja-JP' : 'en-US',
  });
  await context.route('**/*', (r) =>
    r.request().url().startsWith(`${base}/`) ? r.continue() : r.abort(),
  );
  await context.routeWebSocket('**/*', (socket) => socket.close());
  await context.addInitScript((l) => {
    if (!sessionStorage.getItem('seen')) {
      localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false, threads: true }));
      localStorage.setItem('lkjstr:settings', JSON.stringify({ language: l }));
    }
    sessionStorage.setItem('seen', '1');
  }, lang);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(base);
  await page.locator('.view[data-kind="home"] .note').first().waitFor();
  return { context, page };
}
const shoot = async (page, name) =>
  shots && (await page.screenshot({ path: `${shots}/${name}.png` }));

async function phone(browser, base, lang) {
  const w = WORDS[lang];
  const { context, page } = await open(browser, base, lang, { width: 390, height: 844 }, true);
  try {
    // Attribution: a repost by several people names one and counts the rest, never a joined list.
    const ctx = page
      .locator('.view[data-kind="home"] .rline')
      .filter({ has: page.locator('.rdid .ashort-mark:visible') })
      .first();
    await ctx.scrollIntoViewIfNeeded();
    const mark = ctx.locator('.rdid .ashort-mark');
    const count = w.more.exec((await mark.getAttribute('aria-label')) ?? '');
    assert.ok(count, 'the compact count has a localized name');
    assert.equal(await mark.innerText(), w.mark(count[1]));
    const reposter = ctx.locator('.rwho .name');
    assert.equal(await reposter.count(), 1, 'one named reposter');
    assert.ok((await reposter.innerText()).trim(), 'the reposter has a name');
    assert.ok((await ctx.locator('.rdid').innerText()).includes(w.reposted));
    if (shots)
      await ctx
        .locator('xpath=ancestor::*[contains(@class,"note")][1]')
        .screenshot({ path: `${shots}/390x844-${lang}-attribution.png` });
    // Pressing the collapsed Post bar opens the full-screen layer, the keyboard in its field.
    assert.equal(await page.locator('.post-layer').count(), 0);
    await page.locator('.pane.min .tab').tap();
    const layer = page.locator('.post-layer');
    await layer.waitFor();
    await page.waitForTimeout(300);
    const full = await box(page, '.post-layer');
    assert.deepEqual([full.x, full.y, full.w, full.h], [0, 0, 390, 844], 'covers the viewport');
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'TEXTAREA');
    await shoot(page, `390x844-${lang}-post-layer`);
    // A keyboard's worth less height: the bar stays at the bottom of the visible viewport; the text scrolls.
    await page.locator('.post-layer textarea').fill(LONG);
    await page.setViewportSize({ width: 390, height: 500 });
    await page.waitForFunction(
      () => document.querySelector('.post-layer').getBoundingClientRect().height <= 500,
    );
    const small = await box(page, '.post-layer');
    const bar = await box(page, '.post-layer .cbar');
    const send = await box(page, '.post-layer .cbar .btn.primary');
    assert.ok(Math.abs(small.h - 500) <= 1, `layer follows the viewport (${small.h})`);
    assert.ok(Math.abs(bar.b - 500) <= 1, `bar at the bottom edge (${bar.b})`);
    assert.ok(send.y >= 0 && send.b <= 500 && send.r <= 390, 'Post is inside the viewport');
    assert.ok(
      await page
        .locator('.post-layer textarea')
        .evaluate((t) => t.scrollHeight > t.clientHeight || t.clientHeight >= 96),
      'the text has room and scrolls',
    );
    await shoot(page, `390x500-${lang}-post-keyboard`);
    await page.setViewportSize({ width: 390, height: 844 });
    // Closing without posting keeps the draft.
    await page.locator('.post-head button').tap();
    assert.equal(await page.locator('.post-layer').count(), 0);
    await page.locator('.pane.min .tab').tap();
    await layer.waitFor();
    assert.equal(await page.locator('.post-layer textarea').inputValue(), LONG, 'draft kept');
    // Posting closes the layer and returns to Home, where the note is.
    await page.locator('.post-layer textarea').fill(`A note from the phone layer ${lang}`);
    await page.locator('.post-layer .cbar .btn.primary').tap();
    await layer.waitFor({ state: 'detached' });
    await page.locator('.view[data-kind="home"] .note').first().waitFor();
    assert.equal(await page.locator('.pane.min').count(), 1, 'Post is folded again');
    // Pin asks first: Cancel changes nothing.
    const mine = page
      .locator('.view[data-kind="home"] .note:not(.pending)', {
        hasText: 'A note from the phone layer',
      })
      .first();
    await mine.waitFor();
    await mine.locator('.a-more').click();
    await page
      .locator('.menu [role="menuitem"]', {
        hasText: new RegExp(`^${lang === 'ja' ? 'ピン留め' : 'Pin'}$`),
      })
      .click();
    const sheet = page.locator('dialog.confirm-sheet');
    await sheet.waitFor();
    assert.match(await sheet.innerText(), new RegExp(w.pin));
    await shoot(page, `390x844-${lang}-pin-confirm`);
    await sheet.locator('button', { hasText: w.cancel }).click();
    await sheet.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.toast.undo').count(), 0, 'nothing pinned');
  } finally {
    await context.close();
  }
}

async function wideTile(browser, base, lang) {
  const { context, page } = await open(browser, base, lang, { width: 1280, height: 420 }, false);
  try {
    const tile = await box(page, '.pane:has(.view[data-kind="compose"])');
    await page.locator('.view[data-kind="compose"] textarea').fill(LONG);
    const view = await box(page, '.view[data-kind="compose"]');
    const send = await box(page, '.view[data-kind="compose"] .cbar .btn.primary');
    assert.ok(tile.h < 260, `a short Post tile (${tile.h})`);
    assert.ok(
      send.b <= view.b + 1 && send.y >= view.y,
      `Post stays inside its tile (${send.b} / ${view.b})`,
    );
    assert.equal(
      await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.closest('.btn.primary') !== null,
        [send.x + send.w / 2, send.y + send.h / 2],
      ),
      true,
      'Post is what a press reaches',
    );
    await shoot(page, `1280x420-${lang}-short-post-tile`);
    assert.equal(await page.locator('.post-layer').count(), 0, 'wide keeps the Post tab');
  } finally {
    await context.close();
  }
}

/** However many pictures a draft carries, they take one low row and the text keeps the rest (owner Post 442473). */
async function textRoom(browser, base, viewport, touch) {
  const { context, page } = await open(browser, base, 'ja', viewport, touch);
  const size = `${viewport.width}x${viewport.height}`;
  try {
    if (touch) await page.locator('.pane.min .tab').tap();
    const compose = page.locator('.view[data-kind="compose"]');
    await compose.locator('textarea').fill(LONG);
    const png = Buffer.from(
      await page.evaluate(() => {
        const c = document.createElement('canvas');
        c.width = c.height = 40;
        c.getContext('2d').fillRect(0, 0, 40, 40);
        return c.toDataURL('image/png').split(',')[1];
      }),
      'base64',
    );
    const room = { 0: (await box(page, '.view[data-kind="compose"] .ctext')).h };
    for (const count of [1, 4]) {
      const files = Array.from({ length: count === 1 ? 1 : 3 }, (_, i) => ({
        name: `IMG_20261228_${count}${i}.png`,
        mimeType: 'image/png',
        buffer: png,
      }));
      await compose.locator('input[type="file"]').setInputFiles(files);
      await page.waitForFunction(
        (n) => document.querySelectorAll('.thumb.done').length === n,
        count,
      );
      room[count] = (await box(page, '.view[data-kind="compose"] .ctext')).h;
      await shoot(page, `${size}-post-${count}-pictures`);
    }
    assert.ok(
      room[0] - room[1] <= 96 && room[1] - room[4] <= 1 && room[4] >= 200,
      `${size}: the text keeps its room with pictures (${JSON.stringify(room)})`,
    );
    // Eight files, twice what the engine takes at once: the rest wait, and only the refused one fails (Post 463361).
    await compose.locator('input[type="file"]').setInputFiles(
      ['a', 'b', 'c', 'fail'].map((n) => ({
        name: `${n}.png`,
        mimeType: 'image/png',
        buffer: png,
      })),
    );
    await page.waitForFunction(() => document.querySelectorAll('.thumb.done').length === 7);
    await compose.locator('.thumb.failed').waitFor();
    assert.equal(await compose.locator('.upfail').count(), 1, `${size}: one line says what failed`);
    // The menu opens above the phone's full-screen composer: a press reaches it.
    await compose.locator('.upfail .btn').last().click();
    await shoot(page, `${size}-post-failed-menu`);
    await page.locator('.menu button:enabled').first().click();
    assert.equal(await page.locator('.menu').count(), 0);
    await compose.locator('.upfail').waitFor();
  } finally {
    await context.close();
  }
}

try {
  if (shots) await mkdir(shots, { recursive: true });
  const [address] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(([code]) => {
      throw new Error(`Server exited ${code}`);
    }),
  ]);
  const base = String(address).trim();
  const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  try {
    for (const lang of ['en', 'ja']) {
      await phone(browser, base, lang);
      await wideTile(browser, base, lang);
    }
    await textRoom(browser, base, { width: 390, height: 500 }, true); // above a phone's keyboard
    await textRoom(browser, base, { width: 1440, height: 900 }, false);
    console.log(
      'ok smoke post layer (390x844, 390x500, short wide tile, pictures, pin confirm, attribution; en, ja)',
    );
  } finally {
    await browser.close();
  }
} finally {
  if (server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
}
