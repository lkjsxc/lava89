// Owner, Post 235542: timers and alarms saved only on a device that never synced carry into Clock. One pre-sync Timer
// save in IndexedDB and a newer synced Timer record on the relay, through two Clock launches in the real Worker.
import assert from 'node:assert/strict';
import { samples, storage } from './smoke-napplet-sync.mjs';
import { fixtureCrypto, fixtureSign } from './sync-extension-fixture.mjs';

const author = samples.clock.event.pubkey;
const timerKey = [35129, author, 'timer'];
const hour = 3600_000;
const alarm = (id, u, name, at) => ({ id, u, name, at, days: [], on: false });

export function localTimerSeed(now = Date.now()) {
  return {
    namespace: JSON.stringify([...timerKey, 'f'.repeat(64)]),
    revision: JSON.stringify(timerKey),
    value: JSON.stringify({
      v: 1,
      snd: [0, now - 3 * hour],
      timers: [
        {
          id: 'tea',
          u: now - 3 * hour,
          name: 'Local tea',
          dur: 180000,
          end: now - 3 * hour,
          done: 1,
        },
      ],
      alarms: [
        alarm('local', now - 2 * hour, 'Local wake', '06:15'),
        alarm('shared', now - 2 * hour, 'Shared old', '07:00'),
      ],
    }),
  };
}

// Runs in the page before the application: the database the Timer napplet left, written in the upgrade transaction
// so the application's own open waits for it. Only the first launch seeds; the second finds the same database.
export function seedLocalTimer({ namespace, revision, value }) {
  if (window !== window.top || localStorage.getItem('timer-local-seeded')) return;
  localStorage.setItem('timer-local-seeded', '1');
  const request = indexedDB.open('lkjstr-napplets', 2);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore('napplets').put({ items: [['', 'timer', value]] }, namespace);
    db.createObjectStore('builtins').put(
      { namespace, createdAt: 1, event: 'e'.repeat(64) },
      revision,
    );
  };
  request.onsuccess = () => request.result.close();
}

export function syncedTimerRecord(key, pubkey, now) {
  const record = {
    version: 1,
    manifest: timerKey,
    items: [
      [
        'timer',
        JSON.stringify({
          v: 1,
          snd: [1, now - 4 * hour],
          timers: [],
          alarms: [
            alarm('shared', now - hour, 'Shared new', '07:30'),
            alarm('synced', now - hour, 'Synced walk', '08:00'),
          ],
        }),
      ],
    ],
  };
  return fixtureSign(key, {
    kind: 30078,
    pubkey,
    created_at: Math.floor(now / 1000) - 3600,
    tags: [['d', 'lava89:napplet:timer']],
    content: fixtureCrypto(key, 'encrypt', pubkey, JSON.stringify(record)),
  });
}

const sandbox = (page) =>
  page.frameLocator('iframe.napplet-frame:visible').frameLocator('iframe[sandbox="allow-scripts"]');
const byId = (list) => Object.fromEntries(list.map((item) => [item.id, item]));
async function settled(page) {
  for (let i = 0; i < 100; i++) {
    const [raw, adopted] = [
      await storage(page, 'getItem', 'timer'),
      await storage(page, 'getItem', 'timer.adopted'),
    ];
    if (raw && adopted === null) return JSON.parse(raw);
    await page.waitForTimeout(100);
  }
  throw new Error('Clock did not merge and remove timer.adopted');
}
const localNamespace = (page, namespace) =>
  page.evaluate(
    (namespace) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('lkjstr-napplets');
        request.onsuccess = () => {
          const read = request.result
            .transaction('napplets')
            .objectStore('napplets')
            .get(namespace);
          read.onsuccess = () => {
            request.result.close();
            resolve(read.result);
          };
          read.onerror = () => reject(read.error);
        };
        request.onerror = () => reject(request.error);
      }),
    namespace,
  );

export async function checkTimerLocal(
  { device, reqs, closes, writes, wait, key, pubkey, seed },
  errors,
) {
  const page = await device(1440, 'timer-local');
  await wait(() => reqs.length === 1 && closes.length === 1, 'first launch sync read');
  assert.ok(reqs[0]['#d'].includes('lava89:napplet:timer'), 'Timer record not read');
  const frame = sandbox(page);

  // Launch 1: the local-only alarm and timer, the synced alarm, the newer synced copy of the shared alarm.
  const first = await settled(page);
  assert.deepEqual(Object.keys(byId(first.alarms)).sort(), ['local', 'shared', 'synced']);
  assert.equal(byId(first.alarms).shared.name, 'Shared new');
  assert.deepEqual(
    first.timers.map(({ id }) => id),
    ['tea'],
  );
  assert.deepEqual(first.snd, JSON.parse(seed.value).snd, 'older sound choice won');
  await frame.locator('#tabA').click();
  for (const name of ['Local wake', 'Shared new', 'Synced walk'])
    await frame.locator('#aList .card').filter({ hasText: name }).waitFor({ timeout: 5000 });
  assert.equal(await frame.locator('#aList .card').filter({ hasText: 'Shared old' }).count(), 0);
  assert.equal(await frame.locator('#aList .card').count(), 3);
  // The user removes the alarm that came from this device.
  await frame
    .locator('#aList .card')
    .filter({ hasText: 'Local wake' })
    .locator('button.del')
    .click();
  for (let i = 0; ; i++) {
    const state = JSON.parse(await storage(page, 'getItem', 'timer'));
    if (byId(state.alarms).local.del) break;
    assert.ok(i < 100, 'the removal was not saved');
    await page.waitForTimeout(100);
  }
  await page.clock.fastForward(60_100);
  await wait(() => writes.length >= 1, 'Clock did not publish the merged state');
  const published = JSON.parse(fixtureCrypto(key, 'decrypt', pubkey, writes.at(-1).content));
  const sent = JSON.parse(published.items.find(([k]) => k === 'timer')[1]);
  assert.deepEqual(
    sent.alarms
      .filter((a) => !a.del)
      .map(({ id }) => id)
      .sort(),
    ['shared', 'synced'],
  );

  // Launch 2: the removal holds, nothing is handed over again, nothing duplicates.
  await page.reload();
  await page.locator('.tab[data-view="napplet"]').waitFor();
  const second = await settled(page);
  assert.equal(second.alarms.length, 3, 'an alarm duplicated');
  assert.equal(byId(second.alarms).local.del, 1, 'the removed local alarm came back');
  assert.equal(byId(second.alarms).shared.name, 'Shared new');
  assert.deepEqual(
    second.timers.map(({ id }) => id),
    ['tea'],
  );
  await frame.locator('#tabA').click();
  for (const name of ['Shared new', 'Synced walk'])
    await frame.locator('#aList .card').filter({ hasText: name }).waitFor({ timeout: 5000 });
  assert.equal(await frame.locator('#aList .card').count(), 2);

  // The old data stays where it was; the retired Timer record is never rewritten.
  assert.deepEqual(await localNamespace(page, seed.namespace), {
    items: [['', 'timer', seed.value]],
  });
  assert.deepEqual([...new Set(writes.map((event) => event.tags[0][1]))], ['lava89:napplet:clock']);
  assert.deepEqual(errors, [], errors.join('\n'));
  console.log(
    'ok pre-sync Timer save + newer synced item: merged into Clock on launch 1, removal held and nothing re-adopted on launch 2, old namespace kept',
  );
}
