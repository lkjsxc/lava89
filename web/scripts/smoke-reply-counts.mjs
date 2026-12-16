// A note's reply count names its direct replies only (owner Post 293288, 2026-12-16):
// a reply to a reply counts on the reply's row, not on the note above it.
import assert from 'node:assert/strict';
import { seedLayouts } from './smoke-seed.mjs';
import { bech32 } from './smoke-visitors.mjs';

export async function replyCountChecks({
  browser,
  base,
  relayUrl,
  fixture,
  sign,
  add,
  errors,
  check,
  shot,
}) {
  const pubkey = fixture.note.pubkey;
  const at = fixture.note.created_at + 50;
  const note = (created_at, content, tags) => sign({ kind: 1, pubkey, created_at, content, tags });
  const root = await note(at, 'Reply count root', []);
  const reply = await note(at + 1, 'Reply count direct reply', [
    ['e', root.id, relayUrl, 'root'],
    ['p', pubkey],
  ]);
  const answer = await note(at + 2, 'Reply count reply to the reply', [
    ['e', root.id, relayUrl, 'root'],
    ['e', reply.id, relayUrl, 'reply'],
    ['p', pubkey],
  ]);
  for (const event of [root, reply, answer]) add(event);

  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 900, height: 700 },
  });
  try {
    await seedLayouts(context);
    await context.route('**/*', (route) =>
      route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
    );
    await context.addInitScript((url) => {
      localStorage.setItem(
        'lkjstr:relays:',
        JSON.stringify([{ url, read: true, write: false, search: false }]),
      );
    }, relayUrl);
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.goto(`${base}/n/${bech32('note', root.id)}`);
    const row = (id) => page.locator(`.view[data-kind="thread"] [data-note="${id}"]:visible`);
    const count = (id) => row(id).locator('.acts:not(.ref-acts) button.a-reply > span').first();
    await row(answer.id).waitFor();
    // The reply's own count needs the answer in the store, so the root's count is settled too.
    await count(reply.id).filter({ hasText: /^1$/ }).waitFor();
    assert.equal(await count(root.id).textContent(), '1', 'the root counts its one direct reply');
    assert.equal(await count(answer.id).textContent(), '');
    if (shot) await shot(page, 'reply-counts.png');
    check('a thread counts only direct replies on each row');
  } finally {
    await context.close();
  }
}
