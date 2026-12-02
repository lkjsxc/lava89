import assert from 'node:assert/strict';
import { fixtureCrypto, fixtureSign } from './sync-extension-fixture.mjs';

const tag = 'lava89:wm:wide';
const prefix = 'lkjstr:layout:main';
const canon = (value) =>
  JSON.stringify(value, (_, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : x,
  );
const read = (page) =>
  page.evaluate(
    (prefix) =>
      Array.from({ length: 9 }, (_, i) => localStorage.getItem(prefix + (i ? ':' + (i + 1) : ''))),
    prefix,
  );
const parsed = (raw) => ({ version: 1, layouts: raw.map((x) => JSON.parse(x)) });
const views = (layout) =>
  !layout ? [] : layout.type === 'pane' ? layout.tabs : layout.children.flatMap(views);
const tabs = (page) =>
  page.locator('.wm .tab[data-view]').evaluateAll((els) => els.map((el) => el.dataset.view));
const click = (page, id) => page.locator(`.tab[data-view="${id}"]`).click();
const settle = () => new Promise((resolve) => setTimeout(resolve, 500));
const pending = (page) =>
  page.evaluate(
    (tag) =>
      Object.keys(localStorage).some(
        (key) =>
          key.startsWith('lkjstr:sync:') &&
          key.endsWith(tag) &&
          JSON.parse(localStorage.getItem(key)).pending,
      ),
    tag,
  );
const seen = (page, id) =>
  page.waitForFunction(
    ({ tag, id }) =>
      Object.keys(localStorage).some(
        (k) =>
          k.startsWith('lkjstr:sync:') &&
          k.endsWith(tag) &&
          JSON.parse(localStorage.getItem(k)).id === id,
      ),
    { tag, id },
  );

export async function checkTabDup({
  device,
  reqs,
  closes,
  writes,
  records,
  wait,
  wake,
  key,
  pubkey,
  npub2,
}) {
  const a = await device(1440, 'wide-a');
  await wait(() => reqs.length === 1 && closes.length === 1, 'local first read');
  await a.clock.install();
  await click(a, 'account');
  await a.clock.fastForward(60_100);
  await wait(() => writes.length === 1, 'local first write');
  const first = writes[0];
  const plaintext = (event) => fixtureCrypto(key, 'decrypt', pubkey, event.content);
  const firstBytes = plaintext(first);
  const expected = JSON.parse(firstBytes);
  const firstTabs = views(expected.layouts[0]);
  assert.ok(firstTabs.includes('global~2'));
  const aRaw = await read(a);
  assert.equal(canon(parsed(aRaw)), firstBytes);
  const b = await device(1440, 'wide-b', true, 'extension');
  await seen(b, first.id);
  await wait(() => closes.length === 2, 'extension read closed');
  const bRaw = await read(b);
  assert.equal(canon(parsed(bRaw)), firstBytes);
  assert.deepEqual(await tabs(b), firstTabs);
  for (let i = 0; i < 5; i++) {
    await b.reload();
    await b.locator('.acct:not(.out)').waitFor();
    await wait(() => closes.length === i + 3, 'reload read closed');
    await settle();
    assert.deepEqual(await read(b), bRaw, `reload ${i + 1} changed persisted layout`);
    assert.deepEqual(await tabs(b), firstTabs, `reload ${i + 1} changed tabs`);
    assert.equal(await pending(b), false, 'reload queued an echo');
    assert.equal(writes.length, 1, 'reload echoed an EVENT');
    assert.equal(plaintext(records.get(tag)), firstBytes);
  }
  // The first synced layout has Accounts already active. Do not open or select a tab as
  // a side effect of the test; signing out/removing this disposable extension is the only action.
  await b.locator('.view[data-kind="account"]:visible .arow.on [data-f="remove"]').click();
  await b.locator('.acct.out').waitFor();
  assert.deepEqual(await read(b), bRaw);
  await b.locator('.acct.out').click();
  await b.locator('.view[data-kind="account"]:visible [data-f="extension"]').click();
  await b.locator('.acct:not(.out)').waitFor();
  await wait(() => closes.length === 8, 'sign-in read closed');
  await settle();
  assert.deepEqual(await read(b), bRaw);
  assert.deepEqual(await tabs(b), firstTabs);
  // Add a different disposable public-key-only account, then switch back.
  const field = b.locator('.view[data-kind="account"]:visible input[type="password"]').first();
  await field.fill(npub2);
  await field.press('Enter');
  await b.waitForFunction(
    (pubkey) => JSON.parse(localStorage.getItem('lkjstr:account')) !== pubkey,
    pubkey,
  );
  await b.locator('.view[data-kind="account"]:visible .arow:not(.on) [data-f="use"]').click();
  await b.waitForFunction(
    (pubkey) => JSON.parse(localStorage.getItem('lkjstr:account')) === pubkey,
    pubkey,
  );
  await wait(() => closes.length === 9, 'switch-back read closed');
  await settle();
  assert.deepEqual(await read(b), bRaw);
  assert.deepEqual(await tabs(b), firstTabs);
  await b.clock.install();
  await b.clock.fastForward(60_100);
  await settle();
  assert.equal(await pending(b), false, 'unchanged sign-in/switch queued an echo');
  assert.equal(writes.length, 1, 'unchanged sign-in/switch echoed an EVENT');
  await a.reload();
  await wait(() => closes.length === 10, 'local reload read closed');
  await settle();
  assert.deepEqual(await read(a), aRaw);
  assert.equal(plaintext(records.get(tag)), firstBytes);
  console.log('ok clean layout: five reloads, sign-out/in, account switch, local reload, no echo');

  const phone = await device(390, 'phone');
  await wait(() => closes.length === 11, 'phone read closed');
  const phoneRaw = await read(phone);
  assert.ok(!views(parsed(phoneRaw).layouts[0]).includes('global~2'));
  // Two occurrences of the exact same view id are structurally invalid, whereas
  // global and global~2 are two distinct instances. Seed both within and across panes.
  const broken = structuredClone(expected);
  broken.layouts[0].children[0].tabs.push('global');
  broken.layouts[0].children[1].tabs.push('global');
  broken.layouts[1].tabs.push('bookmarks');
  const bad = fixtureSign(key, {
    kind: 30078,
    pubkey,
    created_at: first.created_at + 1,
    tags: [['d', tag]],
    content: fixtureCrypto(key, 'encrypt', pubkey, canon(broken)),
  });
  records.set(tag, bad);
  await wake(a, true);
  await seen(a, bad.id);
  await wait(() => closes.length === 12, 'repair read closed');
  await a.clock.fastForward(60_100);
  await wait(() => writes.length === 2, 'duplicate layout was not repaired on relay');
  const repaired = writes[1];
  const fixed = plaintext(repaired);
  assert.equal(fixed, firstBytes, 'repair changed distinct tabs or other workspace data');
  assert.equal(canon(parsed(await read(a))), firstBytes);
  await a.reload();
  await wait(() => closes.length === 13, 'repaired reload read closed');
  await settle();
  assert.equal(canon(parsed(await read(a))), firstBytes);
  assert.equal(await pending(a), false, 'repaired reload queued another write');
  assert.equal(writes.length, 2);
  await wake(phone);
  await wait(() => closes.length === 14, 'phone wake closed');
  assert.deepEqual(await read(phone), phoneRaw);
  assert.equal(reqs.length, closes.length);
  assert.equal(writes.length, 2);
  console.log(
    `ok duplicate repair: one corrected EVENT, distinct ids and phone preserved; ${reqs.length} REQ/${closes.length} CLOSE, ${writes.length} EVENT total`,
  );
}
