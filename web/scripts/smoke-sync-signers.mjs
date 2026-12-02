import assert from 'node:assert/strict';
import { storage } from './smoke-napplet-sync.mjs';

const calls = (page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem('sync-fixture-calls') ?? '{}'));
const layout = (page, id, active) =>
  page.waitForFunction(
    ({ id, active }) => {
      const value = JSON.parse(localStorage.getItem('lkjstr:layout:main') ?? 'null');
      return value?.id === id && (!active || value.active === active);
    },
    { id, active },
  );
const tab = (page, name) => page.locator(`.tab[data-view="${name}"]`).click();
const settle = () => new Promise((resolve) => setTimeout(resolve, 500));
const seen = (page, tag) =>
  page.waitForFunction(
    (tag) =>
      Object.keys(localStorage).some(
        (key) =>
          key.startsWith('lkjstr:sync:') &&
          key.endsWith(tag) &&
          JSON.parse(localStorage.getItem(key)).id,
      ),
    tag,
  );

export async function checkSignerSync({ device, reqs, closes, writes, wait, wake }) {
  const b = await device(1440, 'wide-b');
  await wait(() => reqs.length === 1 && closes.length === 1, 'local initial read');
  await b.clock.install();
  await tab(b, 'napplet');
  await storage(b, 'setItem', 'cross-signer', 'local-first');
  await b.clock.fastForward(60_100);
  await wait(() => writes.length === 2, 'local wide and napplet writes');
  assert.deepEqual(
    new Set(writes.map((event) => event.tags[0][1])),
    new Set(['lava89:wm:wide', 'lava89:napplet:clock']),
  );
  const a = await device(1440, 'wide-a', true, 'extension');
  await layout(a, 'wide-b', 'napplet');
  await seen(a, 'lava89:napplet:clock');
  const initial = await calls(a);
  assert.equal(initial.decrypt, 2);
  assert.equal(initial.encrypt ?? 0, 0);
  assert.equal(initial.signEvent ?? 0, 0);
  assert.equal(await storage(a, 'getItem', 'cross-signer'), 'local-first');
  // The Worker uses real epoch time for signer deadlines; keep both fake quiet intervals behind it.
  await a.clock.install({ time: Date.now() - 125_000 });
  await storage(a, 'setItem', 'cross-signer', 'extension-next');
  await a.clock.fastForward(60_100);
  await wait(() => writes.length === 3, 'extension napplet write');
  assert.equal(writes[2].tags[0][1], 'lava89:napplet:clock');
  const nappletCalls = await calls(a);
  assert.equal(nappletCalls.encrypt, 1);
  assert.equal(nappletCalls.signEvent, 1);
  await wake(b, true);
  await b.waitForFunction(() =>
    Object.keys(localStorage).some(
      (k) => k.includes('napplet-shared:') && localStorage.getItem(k)?.includes('extension-next'),
    ),
  );
  assert.equal(await storage(b, 'getItem', 'cross-signer'), 'extension-next');
  await a.reload();
  await a.locator('.acct:not(.out)').waitFor();
  await wait(() => reqs.length === 4 && closes.length === 4, 'extension reload read');
  await settle();
  assert.deepEqual(await calls(a), nappletCalls, 'known IDs should avoid all reload signer calls');
  await layout(a, 'wide-b', 'napplet');
  const phone = await device(390, 'phone');
  await wait(() => reqs.length === 5 && closes.length === 5, 'phone read');
  await layout(phone, 'phone');
  assert.equal(writes.length, 3, 'fresh default was published');
  for (let i = 0; i < 10; i++) await tab(a, ['home', 'global', 'bookmarks'][i % 3]);
  assert.equal(writes.length, 3, 'premature extension write');
  await a.clock.fastForward(60_100);
  await wait(() => writes.length === 4, 'ten extension edits -> one write');
  const layoutCalls = await calls(a);
  assert.equal(layoutCalls.encrypt, 2);
  assert.equal(layoutCalls.signEvent, 2);
  await wake(b, true);
  await layout(b, 'wide-b', 'home');
  await a.reload();
  await a.locator('.acct:not(.out)').waitFor();
  await wait(() => reqs.length === 7 && closes.length === 7, 'second extension reload read');
  await settle();
  const extension = await calls(a);
  assert.deepEqual(extension, layoutCalls);
  const readCount = reqs.length;
  const writeCount = writes.length;
  const unsupported = await device(1440, 'unsupported', true, 'unsupported');
  await settle();
  assert.equal(reqs.length, readCount, 'unsupported extension read');
  assert.deepEqual(await calls(unsupported), { getPublicKey: 1 });
  const denied = await device(1440, 'denied', true, 'denied');
  await denied.waitForFunction(() =>
    Object.keys(sessionStorage).some((k) => k.includes('sync-denied:')),
  );
  const refusal = await calls(denied);
  assert.equal(refusal.decrypt, 1);
  const deniedReadCount = reqs.length;
  await denied.reload();
  await denied.locator('.acct:not(.out)').waitFor();
  await wake(denied);
  await settle();
  assert.deepEqual(await calls(denied), refusal);
  assert.equal(reqs.length, deniedReadCount);
  const off = await device(1440, 'off', false, 'extension');
  await wake(off);
  await settle();
  assert.deepEqual(await calls(off), { getPublicKey: 1 });
  assert.equal(reqs.length, deniedReadCount);
  assert.equal(writes.length, writeCount);
  assert.equal(reqs.length, closes.length);
  console.log(
    JSON.stringify({
      initial,
      afterLayout: layoutCalls,
      extension,
      refusal,
      unsupported: await calls(unsupported),
      off: await calls(off),
      reqs: reqs.length,
      closes: closes.length,
      writes: writes.length,
    }),
  );
  console.log(
    'ok sync signers: local <-> NIP-07, phone separate, cached reload, denial and opt-out bounded',
  );
}
