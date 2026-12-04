import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { configureAccount, expect, openContext, startRelay } from './react-now-fixture.mjs';
import { fixtureSign } from './sync-extension-fixture.mjs';
import { pane, phone, pointer, width } from './wm-sync-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const fixture = await startRelay(repo, resolve(repo, 'dist'), { echo: true });
let browser;
try {
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  const { base, relayUrl, add, wireEvents } = fixture;
  const ctx = await openContext(browser, { width, theme: 'light', base, relayUrl });
  const reader = schnorr.utils.randomSecretKey();
  const author = schnorr.utils.randomSecretKey();
  const publicKey = (key) => Buffer.from(schnorr.getPublicKey(key)).toString('hex');
  const pubkey = publicKey(reader);
  const created_at = Math.floor(Date.now() / 1000) - 30;
  const event = (key, kind, content, tags = [], offset = 0) =>
    fixtureSign(key, {
      kind,
      content,
      tags,
      pubkey: publicKey(key),
      created_at: created_at + offset,
    });
  const plain = event(author, 1, 'A note for the unresized tile.');
  const resized = event(
    author,
    1,
    'The same street looks different from the far end in the morning light. Across the road, a window opens onto the garden.',
    [],
    1,
  );
  for (const e of [
    event(reader, 10002, '', [['r', relayUrl]]),
    event(author, 10002, '', [['r', relayUrl]]),
    plain,
    resized,
    ...[plain, resized].map((note) =>
      event(author, 7, '+', [
        ['e', note.id],
        ['p', note.pubkey],
        ['k', '1'],
      ]),
    ),
  ])
    add(e);
  await configureAccount(
    ctx,
    {
      pubkey,
      relayUrl,
      layout: {
        type: 'split',
        id: 'post-action-split',
        dir: 'row',
        sizes: phone ? [0.56, 0.44] : [0.54, 0.46],
        children: [pane('feed', 'global'), pane('docs', 'docs')],
      },
    },
    (request) => fixtureSign(reader, request),
  );
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const press = (locator) => (phone ? locator.tap() : locator.click());
  await page.goto(base);
  await press(page.locator('.acct.out'));
  await press(page.locator('[data-f="extension"]:visible'));
  await page.locator('.acct:not(.out)').waitFor();
  const chip = (id) => page.locator(`.view[data-kind="global"] .note[data-note="${id}"] .rchip`);
  for (const note of [plain, resized]) await expect.pressed(chip(note.id), false);

  async function react(note, label) {
    const button = chip(note.id);
    await press(button.locator(':scope > span:last-child'));
    await expect.pressed(button, true);
    await expect.busy(button, false);
    const sent = wireEvents.filter(
      (e) =>
        e.kind === 7 &&
        e.pubkey === pubkey &&
        e.tags.some(([t, id]) => t === 'e' && id === note.id),
    );
    assert.equal(sent.length, 1, `${label}: expected one publication`);
    assert.equal(await button.getAttribute('aria-pressed'), 'true', label);
  }

  // Let feed hydration settle before the control press. The second press is right after release.
  await page.waitForTimeout(450);
  await react(plain, 'without resize');
  const divider = page.locator('[data-split="post-action-split"] > .handle');
  const before = await divider.boundingBox();
  const point = { x: Math.round(before.x + before.width / 2), y: Math.round(before.y + 50) };
  const drag = await pointer(page);
  await drag.start(point);
  await drag.move({ ...point, x: point.x + (phone ? 34 : -220) });
  await drag.end();
  const after = await divider.boundingBox();
  assert.ok(Math.abs(after.x - before.x) > 25, 'the divider committed a resize');
  await react(resized, 'immediately after resize');
  await drag.detach();
  await ctx.close();
  console.log(
    `ok wm post actions ${width}: ${phone ? 'tap' : 'click'} before and after divider resize`,
  );
} finally {
  try {
    await browser?.close();
  } finally {
    await fixture.close();
  }
}
