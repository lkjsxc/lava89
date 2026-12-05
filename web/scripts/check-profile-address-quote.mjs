import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { bech32 } from '@scure/base';
import { chromium } from 'playwright-core';
import { actor } from '../../scripts/library-browser-relay.mjs';
import { configureAccount, expect, openContext, startRelay } from './react-now-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const reader = actor();
const target = actor();
const absent = actor();
const time = Math.floor(Date.now() / 1000) - 20;
const sign = (owner, kind, content, tags = [], created_at = time) =>
  owner.sign({ kind, content, tags, created_at });
const coordinate = (key) => `0:${key}:`;
function pointer(relayHint = '') {
  const hints = relayHint ? [1, Buffer.byteLength(relayHint), ...Buffer.from(relayHint)] : [];
  const fields = Uint8Array.of(
    0,
    0,
    ...hints,
    2,
    32,
    ...Buffer.from(target.pubkey, 'hex'),
    3,
    4,
    0,
    0,
    0,
    0,
  );
  return bech32.encode('naddr', bech32.toWords(fields), 5000);
}
const address = pointer();
const qOnly = sign(actor(), 1, 'Profile quote in a tag', [['q', coordinate(target.pubkey), '']]);
const inline = sign(
  actor(),
  1,
  `Profile quote in text\nnostr:${address}`,
  [['q', coordinate(target.pubkey)]],
  time + 1,
);
const missing = sign(actor(), 1, 'Unavailable profile quote', [['q', coordinate(absent.pubkey)]]);
const profile = sign(
  target,
  0,
  JSON.stringify({
    display_name: 'Signed fixture profile',
    name: 'fixture',
    nip05: 'fixture@example.test',
    about: 'A public fixture biography',
  }),
);
const malformed = sign(absent, 0, '{"fixture-raw-must-not-appear":');
const mute = sign(reader, 10000, '', [['p', target.pubkey]]);
const held = [];
let supply = false;
const relay = await startRelay(repo, process.env.LKJSTR_SMOKE_DIST ?? resolve(repo, 'dist'), {
  onRequest(socket, sub, filters) {
    const lookup = filters.find(
      (f) =>
        f.kinds?.length === 1 &&
        f.kinds[0] === 0 &&
        f.authors?.length === 1 &&
        f.authors[0] === target.pubkey,
    );
    if (!lookup) return false;
    assert.equal(Object.hasOwn(lookup, '#d'), false);
    if (!supply) held.push({ socket, sub });
    else socket.send(JSON.stringify(['EOSE', sub]));
    return true;
  },
});
const shots = process.env.LAVA89_PROFILE_QUOTE_SHOTS;
const relayHint = `${relay.relayUrl}/`;
let browser;
try {
  if (shots) await mkdir(shots, { recursive: true });
  for (const event of [qOnly, missing, malformed, mute]) relay.add(event);
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  const context = await openContext(browser, { width: 1440, theme: 'dark', ...relay });
  const prepared = [];
  const draft = `Unpublished fixture\nnostr:${pointer(relayHint)}`;
  await configureAccount(
    context,
    {
      pubkey: reader.pubkey,
      relayUrl: relay.relayUrl,
      tabs: ['global', 'compose'],
    },
    (event) => {
      if (event.kind === 1 && event.content === draft) {
        prepared.push(event);
        throw new Error('Fixture stops the draft before signing');
      }
      return reader.sign(event);
    },
  );
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const shot = (name) => shots && page.screenshot({ path: resolve(shots, `${name}.png`) });
  const view = (kind) => page.locator(`.view[data-kind="${kind}"]:visible`);
  const card = (event) =>
    view('global').locator(`[data-note="${event.id}"] [data-address-kind="profile"]`);
  await page.goto(relay.base);
  await card(qOnly).and(page.getByRole('status')).waitFor();
  await expect.find(() => held.length > 0, 15000);
  await shot('loading');
  supply = true;
  relay.add(profile);
  for (const { socket, sub } of held) {
    if (socket.isOpen()) socket.send(JSON.stringify(['EOSE', sub]));
  }
  await card(qOnly).getByText('A public fixture biography', { exact: true }).waitFor();
  const absentCard = card(missing).filter({ hasText: 'The referenced item could not be found.' });
  await absentCard.waitFor();
  assert.equal(await absentCard.getAttribute('role'), null);
  assert.equal(await page.getByText('fixture-raw-must-not-appear', { exact: false }).count(), 0);
  await shot('missing');

  // Wait for the event transaction, then restart the Worker with both relay reads and view replay suppressed.
  await expect.find(
    () =>
      page.evaluate(
        async (ids) => {
          const db = await new Promise((resolve, reject) => {
            const open = indexedDB.open('lkjstr-wasm');
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
          });
          try {
            const events = db.transaction('events').objectStore('events');
            const keys = await Promise.all(
              ids.map(
                (id) =>
                  new Promise((resolve, reject) => {
                    const get = events.getKey(id);
                    get.onsuccess = () => resolve(get.result);
                    get.onerror = () => reject(get.error);
                  }),
              ),
            );
            return keys.every((key, index) => key === ids[index]);
          } finally {
            db.close();
          }
        },
        [qOnly.id, profile.id],
      ),
    20000,
    'the committed quote parent and profile',
  );
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('lkjstr:public-view:1:')) localStorage.removeItem(key);
    }
  });
  relay.setUnavailable(true);
  await page.reload();
  await card(qOnly).getByText('A public fixture biography', { exact: true }).waitFor();
  relay.setUnavailable(false);

  // Exact profile requests now receive empty EOSE. The second parent reuses the already verified metadata.
  relay.add(inline);
  const inlineCard = card(inline);
  await inlineCard.getByText('Signed fixture profile', { exact: true }).waitFor();
  assert.equal(await inlineCard.count(), 1);
  assert.equal(await inlineCard.getAttribute('role'), 'link');
  await shot('resolved');
  await inlineCard.click();
  await view('profile')
    .locator('.profile')
    .getByText('Signed fixture profile', { exact: true })
    .first()
    .waitFor();
  assert.equal(context.pages().length, 1);

  await page.locator('.acct.out').click();
  await view('account').locator('[data-f="extension"]').click();
  await page.locator('.acct:not(.out)').waitFor();
  await page.locator('.tab[data-view="global"]').first().click();
  const muted = card(inline).filter({ hasText: /muted/i });
  await muted.waitFor();
  assert.equal(await muted.getAttribute('role'), null);
  assert.equal(await muted.getByText('Signed fixture profile', { exact: true }).count(), 0);
  await shot('muted');

  await page.locator('.tab[data-view="compose"]').first().click();
  await view('compose').locator('.ctext').fill(draft);
  await view('compose').getByRole('button', { name: 'Post', exact: true }).click();
  const unsigned = await expect.find(() => prepared[0], 20000);
  assert.deepEqual(
    unsigned.tags.filter(([type]) => type === 'q'),
    [['q', coordinate(target.pubkey), relayHint]],
  );
  assert.equal(
    relay.wireEvents.some((event) => event.content === draft),
    false,
  );
  assert.deepEqual(errors, []);
  console.log('ok profile address quotes');
} finally {
  await browser?.close();
  await relay.close();
}
