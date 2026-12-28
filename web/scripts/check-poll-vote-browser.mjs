// A vote through the shipped engine on a disposable loopback relay: refused, sent again, changed, and read back.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { configureAccount, openContext, startRelay } from './react-now-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const publicKey = (key) => Buffer.from(schnorr.getPublicKey(key)).toString('hex');
function sign(key, { kind, created_at, tags, content }) {
  const pubkey = publicKey(key);
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex');
  return { id, pubkey, kind, created_at, tags, content, sig };
}

async function run(browser, width, theme) {
  let refuse = true;
  const fixture = await startRelay(repo, join(repo, 'dist'), {
    onPublish: ({ event, reply }) => reply(event.kind !== 1018 || !refuse),
  });
  const { base, relayUrl, add, wireEvents } = fixture;
  try {
    const ctx = await openContext(browser, { width, theme, base, relayUrl });
    try {
      const [key, author] = [schnorr.utils.randomSecretKey(), schnorr.utils.randomSecretKey()];
      const pubkey = publicKey(key);
      const created_at = Math.floor(Date.now() / 1000) - 30;
      const poll = sign(author, {
        kind: 1068,
        content: 'Tea or coffee?',
        created_at,
        tags: [
          ['option', 'a', 'Tea'],
          ['option', 'b', 'Coffee'],
          ['relay', relayUrl],
          ['endsAt', String(created_at + 86_400)],
        ],
      });
      const list = { kind: 10002, content: '', created_at, tags: [['r', relayUrl]] };
      for (const event of [sign(author, list), sign(key, list), poll]) add(event);
      await configureAccount(ctx, { pubkey, relayUrl, tabs: ['global'] }, (request) =>
        sign(key, request),
      );
      const page = await ctx.newPage();
      page.setDefaultTimeout(12_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      const tap = (locator) => (width === 390 ? locator.tap() : locator.click());
      await page.goto(base);
      await tap(page.locator('.acct.out'));
      await tap(page.locator('[data-f="extension"]:visible'));
      await page.locator('.acct:not(.out)').waitFor();
      const row = page.locator(`.view[data-kind="global"] .note[data-note="${poll.id}"]`).first();
      const option = (at) => row.locator(`[data-f="poll-${at}"]`);
      const send = row.locator('[data-f="poll-send"]');
      const said = (text) => row.locator('.psaid', { hasText: text }).waitFor();
      const votes = () => wireEvents.filter((event) => event.kind === 1018);
      const share = (at, text) => option(at).locator('.pnum', { hasText: text }).waitFor();

      await tap(option(1));
      await said('Votes are public');
      assert.equal(votes().length, 0, 'a pick alone sends nothing');
      await tap(send);
      await page.getByText('Your vote was not sent').first().waitFor();
      assert.equal(await option(1).getAttribute('aria-pressed'), 'true', 'a refused pick stays');
      assert.equal(await option(1).locator('.pnum').count(), 0, 'a refused vote is not counted');

      refuse = false;
      await tap(send);
      await said('1 voted');
      await share(1, '1 100%');
      await tap(option(0));
      await send.filter({ hasText: 'Change vote' }).waitFor();
      await tap(send);
      await share(0, '1 100%');
      await said('1 voted');
      const sent = [...new Map(votes().map((event) => [event.id, event])).values()];
      const [first, last] = [sent.at(0), sent.at(-1)];
      assert.deepEqual(last.tags, [
        ['e', poll.id],
        ['response', 'a'],
      ]);
      assert.ok(last.created_at > first.created_at, 'the changed vote is dated later');
      // Someone else votes. Votes are read when the poll is opened, so theirs shows on coming back.
      const tags = [
        ['e', poll.id],
        ['response', 'b'],
      ];
      add(sign(author, { kind: 1018, content: '', created_at: created_at + 1, tags }));
      await page.reload();
      await said('2 voted');
      await share(1, '1 50%');
      assert.equal(await option(0).getAttribute('aria-pressed'), 'true', 'the vote is read back');
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  } finally {
    await fixture.close();
  }
}

const browser = await chromium.launch({
  args: ['--no-sandbox'],
  ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
});
try {
  await Promise.all([run(browser, 390, 'light'), run(browser, 1000, 'dark')]);
  console.log('ok poll vote');
} finally {
  await browser.close();
}
