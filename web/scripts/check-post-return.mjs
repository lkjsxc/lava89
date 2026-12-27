// Exercise the real Worker against an isolated loopback relay with individually held OKs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium, devices, webkit } from 'playwright-core';
import { configureAccount, expect, openContext, startRelay } from './react-now-fixture.mjs';
import { installSoundProbe, soundProbe } from './sounds-audio-hook.mjs';

const repo = resolve(import.meta.dirname, '../..');
const pub = (key) => Buffer.from(schnorr.getPublicKey(key)).toString('hex');
function sign(key, { kind, content, tags, created_at }) {
  const pubkey = pub(key);
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex');
  return { id, pubkey, kind, content, tags, created_at, sig };
}

const pane = (id, tabs, zoom) => ({ type: 'pane', id, tabs, active: tabs[0], zoom });
const read = pane('read', ['global', 'docs']);
const reused = pane('read', ['global', 'compose', 'docs']);
const twoTiles = (zoom) => ({
  type: 'split',
  id: 'split',
  dir: 'col',
  children: [read, pane('post', ['compose'], zoom)],
  sizes: [0.6, 0.4],
});
const cases = [
  { name: 'new composer', layout: read, returns: true },
  { name: 'reused composer by key', layout: reused, returns: true, key: true },
  { name: 'reused composer in another tile', layout: twoTiles(), returns: true },
  { name: 'folded layer', layout: twoTiles('min'), returns: true },
  { name: 'rejected', layout: reused },
  { name: 'pending', layout: reused },
  { name: 'switched tabs', layout: reused },
  { name: 'switched away and back', layout: reused },
  { name: 'older send', layout: reused },
  { name: 'origin closed', layout: reused },
  { name: 'desktop', layout: reused, width: 1440 },
];

// Desktop WebKit cannot show an iOS keyboard, so exercise its viewport events with focus in the Post field.
function keyboardViewport(page, open) {
  return page.evaluate((open) => {
    const port = visualViewport;
    if (open)
      Object.defineProperty(port, 'height', { configurable: true, value: port.height - 300 });
    else delete port.height;
    port.dispatchEvent(new Event('resize'));
  }, open);
}

function readingPlace(view) {
  return view.evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const row = Array.from(el.querySelectorAll('.note[data-note]')).find(
      (note) => note.getBoundingClientRect().bottom > top + 1,
    );
    return {
      note: row?.dataset.note,
      offset: row && row.getBoundingClientRect().top - top,
      scroll: el.scrollTop,
    };
  });
}

async function run(browser, engine, fixture, scenario) {
  const { name, layout, returns, key, width = 390 } = scenario;
  const { base, relayUrl, frames, add } = fixture;
  const account = schnorr.utils.randomSecretKey();
  const pubkey = pub(account);
  const now = Math.floor(Date.now() / 1000);
  add(sign(account, { kind: 10002, content: '', tags: [['r', relayUrl]], created_at: now - 5 }));
  const ios = engine === 'webkit' && width === 390;
  const context = await openContext(browser, {
    width,
    theme: 'light',
    base,
    relayUrl,
    userAgent: ios ? devices['iPhone 13'].userAgent : undefined,
  });
  try {
    await configureAccount(context, { pubkey, relayUrl, layout }, (event) => sign(account, event));
    if (name === 'new composer') {
      await context.addInitScript(installSoundProbe, soundProbe(false));
      await context.addInitScript(() =>
        localStorage.setItem('lkjstr:settings', JSON.stringify({ soundOn: true })),
      );
    }
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.setDefaultTimeout(15_000);
    await page.goto(base);
    const press = (target) => (width === 390 ? target.tap() : target.click());
    const tab = (id) => page.locator(`.tab[data-view="${id}"]`);
    const switchTab = (id) => press(tab(id).locator('> .tab-pick'));
    const active = (id) => tab(id).and(page.locator('.active'));
    const global = page.locator('.view[data-kind="global"]');
    const post = page.locator('.view[data-kind="compose"]');
    const field = post.locator('textarea');
    const layer = page.locator('.post-layer');
    const launch = () =>
      key
        ? page.keyboard.press('n')
        : press(
            page
              .getByRole('button', { name: 'Post', exact: true })
              .and(page.locator('.bar button')),
          );

    await press(page.locator('.acct.out'));
    await press(page.locator('[data-f=extension]:visible'));
    await page.locator('.acct:not(.out)').waitFor();
    await active('global').waitFor();
    await page.waitForFunction(
      () => document.querySelectorAll('.view[data-kind=global] .note').length >= 12,
    );
    // Pin the active tile and read a settled scroll position without triggering the feed's paging threshold.
    await switchTab('global');
    await global.evaluate((el) => {
      el.scrollTop = 307;
    });
    const before = await readingPlace(global);
    assert.ok(
      before.note && before.scroll >= 300,
      `expected a reading place, got ${JSON.stringify(before)}`,
    );

    if (name === 'older send') await switchTab('compose');
    else await launch();
    await field.waitFor();
    if (name === 'reused composer in another tile')
      await page.locator('.pane.cur[data-pane="post"]').waitFor();
    assert.equal(await layer.count(), name === 'folded layer' ? 1 : 0);
    assert.equal(await tab('compose').count(), 1);
    const title = `Post return ${engine} ${name}`;
    await field.fill(title);
    await post.evaluate((el) => {
      window.postSuccess = false;
      el.addEventListener(
        'lava89-posted',
        () => {
          window.postSuccess = true;
        },
        { once: true },
      );
    });
    if (key) {
      const mod = await page.evaluate(() =>
        /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? 'Meta' : 'Control',
      );
      await field.press(`${mod}+Enter`);
    } else await press(post.locator('.cbar .primary'));
    const frame = await expect.find(() => frames.find(({ event }) => event.content === title));
    const status = (phase) =>
      post.locator(`.csend[data-phase="${phase}"][data-event="${frame.event.id}"]`);
    assert.equal(await status('sent').count(), 0);
    assert.equal(await post.isVisible(), true);

    let reading = '';
    if (name === 'rejected') {
      for (const reply of frame.replies) reply(false);
      await post.locator(`.cdraft[data-phase="refused"][data-event="${frame.event.id}"]`).waitFor();
      await active('compose').waitFor();
    } else if (name === 'pending') {
      await post.locator(`.cdraft[data-phase="sending"][data-event="${frame.event.id}"]`).waitFor();
      await active('compose').waitFor();
    } else {
      if (name.startsWith('switched')) {
        await switchTab('docs');
        await active('docs').waitFor();
        if (name === 'switched away and back') await switchTab('compose');
      }
      if (name === 'older send') {
        await switchTab('global');
        await launch();
        await field.waitFor();
      }
      if (name === 'origin closed') {
        await tab('global').dispatchEvent('auxclick', { button: 1 }); // a phone's tab behind has no ×
        await tab('global').waitFor({ state: 'detached' });
      }
      if (returns) {
        await field.fill('A second draft stays in Post');
        assert.equal(await field.evaluate((el) => document.activeElement === el), true);
        if (ios) await keyboardViewport(page, true);
      }
      for (const reply of frame.replies) reply(true);
      await page.waitForFunction(() => window.postSuccess);
      if (returns) {
        if (ios) await keyboardViewport(page, false);
        await layer.waitFor({ state: 'detached' });
        await global.waitFor();
        await active('global').waitFor();
        await page.locator('.pane.cur[data-pane="read"]').waitFor();
        const after = await readingPlace(global);
        // A live insertion above the viewport can change the native offset while keeping the note in place.
        assert.equal(after.note, before.note, 'same note at the reading position');
        assert.ok(
          Math.abs(after.offset - before.offset) <= 1,
          `reading offset ${before.offset} -> ${after.offset}`,
        );
        reading = ` reading offset ${before.offset}->${after.offset}px (scroll ${before.scroll}->${after.scroll}px)`;
        assert.equal(await page.locator('textarea:focus').count(), 0);
        if (name === 'new composer')
          await page.waitForFunction(() =>
            globalThis.soundStarts.some(({ kind }) => kind === 'shupo'),
          );
        await switchTab('compose');
        await field.waitFor();
        assert.equal(await field.inputValue(), 'A second draft stays in Post');
        await status('sent').waitFor();
      } else if (name === 'switched tabs') {
        await active('docs').waitFor();
        assert.equal(await post.isVisible(), false);
      } else {
        await active('compose').waitFor();
        await status('sent').waitFor();
      }
    }
    assert.deepEqual(errors, []);
    console.log(`ok ${engine} ${width} ${name}${reading}`);
  } finally {
    await context.close();
  }
}

const fixture = await startRelay(repo, join(repo, 'dist'));
try {
  const author = schnorr.utils.randomSecretKey();
  const now = Math.floor(Date.now() / 1000);
  for (let index = 0; index < 100; index++)
    fixture.add(
      sign(author, {
        kind: 1,
        created_at: now - 1 - index,
        content: `Loopback timeline note ${index}, with enough text for a second line on the phone.`,
        tags: [],
      }),
    );
  fixture.held.add(undefined); // ordinary notes have no event target; the case releases each exact frame
  for (const [engine, launcher] of [
    ['chromium', chromium],
    ['webkit', webkit],
  ]) {
    const browser = await launcher.launch();
    try {
      for (const scenario of cases) await run(browser, engine, fixture, scenario);
    } finally {
      await browser.close();
    }
  }
} finally {
  await fixture.close();
}
