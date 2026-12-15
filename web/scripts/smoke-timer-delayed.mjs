// Post 235542: a Timer revision that arrives after Clock launched still reaches Clock, in the real Worker with native
// storage. Account A upgrades from the boolean adoption marker with an unpublished Timer edit from before retirement;
// its signed Timer record (a deletion and a new alarm) is withheld by the relay until a later read. Then a reload, a
// second account B with its own Timer record, and the switch back to A: nothing duplicates, mixes or goes missing.
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { samples, storage } from './smoke-napplet-sync.mjs';
import { bech32 } from './smoke-visitors.mjs';
import { fixtureCrypto, fixtureSign } from './sync-extension-fixture.mjs';

const author = samples.clock.event.pubkey;
const timerKey = [35129, author, 'timer'];
const clockKey = [35129, author, 'clock'];
const hour = 3600_000;
const alarm = (id, u, name, at) => ({ id, u, name, at, days: [], on: false });
const record = (manifest, value) => ({
  items: [['timer', JSON.stringify(value)]],
  manifest,
  version: 1,
});

// Runs in the page before the application, once per profile: what lava89 v0.4.170 left for account A.
export function seedDelayedTimer({ pubkey, timer, clock }) {
  if (window !== window.top || localStorage.getItem('timer-delayed-seeded')) return;
  localStorage.setItem('timer-delayed-seeded', '1');
  const put = (key, value) => localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
  const timerTag = 'lava89:napplet:timer';
  put(`napplet-shared:${pubkey}:${JSON.stringify(timer.manifest)}`, timer);
  // The pre-retirement edit was never published (no signed revision yet), so it is still pending.
  put(`sync:${pubkey}:${timerTag}`, {
    at: -1,
    id: '',
    attempt: -60000,
    pending: JSON.stringify(timer),
  });
  put(`napplet-shared:${pubkey}:${JSON.stringify(clock.manifest)}`, clock);
  // v0.4.170 set this boolean even when its launch read returned nothing.
  put(`napplet-shared-adopted:${pubkey}:${JSON.stringify(clock.manifest)}`, true);
}

export function delayedTimerSeed(pubkey, now = Date.now()) {
  return {
    pubkey,
    timer: record(timerKey, {
      v: 1,
      snd: [0, now - 5 * hour],
      timers: [],
      alarms: [
        alarm('edit', now - 5 * hour, 'Edit swim', '09:00'),
        alarm('gone', now - 5 * hour, 'Gone run', '10:00'),
      ],
    }),
    clock: record(clockKey, {
      v: 1,
      snd: [1, now - 6 * hour],
      timers: [],
      alarms: [alarm('own', now - 6 * hour, 'Own bell', '06:00')],
    }),
  };
}

const signedTimer = (key, pubkey, at, value) =>
  fixtureSign(key, {
    kind: 30078,
    pubkey,
    created_at: Math.floor(at / 1000),
    tags: [['d', 'lava89:napplet:timer']],
    content: fixtureCrypto(key, 'encrypt', pubkey, JSON.stringify(record(timerKey, value))),
  });

const sandbox = (page) =>
  page.frameLocator('iframe.napplet-frame:visible').frameLocator('iframe[sandbox="allow-scripts"]');
const live = (state) =>
  state.alarms
    .filter((a) => !a.del)
    .map(({ name }) => name)
    .sort();
const ids = (state) => state.alarms.map(({ id }) => id).sort();
const stored = (page, pubkey) =>
  page.evaluate(
    ({ pubkey, manifest }) => {
      const raw = localStorage.getItem(
        `lkjstr:napplet-shared:${pubkey}:${JSON.stringify(manifest)}`,
      );
      const items = raw ? JSON.parse(raw).items : [];
      return Object.fromEntries(items);
    },
    { pubkey, manifest: clockKey },
  );

// Clock refreshes every 15 s. Advancing the page clock alone did not fire that refresh in the nested sandbox frame
// (measured 2026-12-13, while test timers set later did fire), so also wait up to 45 s of real time.
async function shows(page, names, message) {
  const frame = sandbox(page);
  for (let i = 0; i < 90; i++) {
    const [raw, adopted] = [
      await storage(page, 'getItem', 'timer'),
      await storage(page, 'getItem', 'timer.adopted'),
    ];
    if (raw && adopted === null) {
      const state = JSON.parse(raw);
      if (JSON.stringify(live(state)) === JSON.stringify([...names].sort())) {
        await frame.locator('#tabA').click();
        for (const name of names)
          await frame.locator('#aList .card').filter({ hasText: name }).waitFor({ timeout: 5000 });
        assert.equal(await frame.locator('#aList .card').count(), names.length, message);
        return state;
      }
    }
    await page.clock.fastForward(15_100);
    await page.waitForTimeout(500);
  }
  const raw = await storage(page, 'getItem', 'timer');
  const journal = await page.evaluate(() =>
    Object.entries(localStorage)
      .filter(([key]) => /^lkjstr:(sync:.*napplet:(clock|timer)|napplet-shared)/.test(key))
      .map(([key, value]) => `${key.replace(/[0-9a-f]{64}/g, '<key>')} ${value.slice(0, 1600)}`),
  );
  journal.push(
    `cards: ${(await sandbox(page).locator('#aList .card').allTextContents()).join(' | ')}`,
  );
  throw new Error(
    `${message}: Clock has ${raw ? live(JSON.parse(raw)).join(', ') : 'nothing'}\n${journal.join('\n')}`,
  );
}

export async function checkTimerDelayed(
  { device, reqs, closes, writes, wait, wake, key, pubkey, hold, records },
  errors,
) {
  const now = Date.now();
  const timerA = signedTimer(key, pubkey, now - hour, {
    v: 1,
    snd: [1, now - 4 * hour],
    timers: [],
    alarms: [
      { id: 'gone', u: now - 2 * hour, del: 1 },
      alarm('signed', now - 2 * hour, 'Signed yoga', '11:00'),
    ],
  });
  records.set('lava89:napplet:timer', timerA);
  const otherKey = randomBytes(32);
  const ecdh = createECDH('secp256k1');
  ecdh.setPrivateKey(otherKey);
  const other = ecdh.getPublicKey('hex', 'compressed').slice(2);
  // Kept apart from relay writes, which are keyed by tag alone.
  records.set(
    `${other}:lava89:napplet:timer`,
    signedTimer(otherKey, other, now - hour, {
      v: 1,
      snd: [1, now - hour],
      timers: [],
      alarms: [alarm('b-walk', now - hour, 'B walk', '12:00')],
    }),
  );

  // Launch 1: the relay answers nothing, the read fails after 5 s and Clock is released without the signed record.
  hold.silent = true;
  const page = await device(1440, 'timer-delayed');
  await wait(() => reqs.length === 1, 'launch sync read');
  const first = await shows(page, ['Edit swim', 'Gone run', 'Own bell'], 'launch without relay');
  assert.deepEqual(ids(first), ['edit', 'gone', 'own'], 'launch without relay');
  assert.equal(writes.length, 0, 'published before any read settled');

  // The relay recovers; a later read (wake after a long hidden period) brings the signed revision to Clock.
  // Failed reads also retry after 5, 15 and 60 s (1a90bdb4e), so count reads from here, not from launch.
  const failed = reqs.length;
  hold.silent = false;
  await wake(page, true);
  await wait(() => reqs.length > failed && closes.length >= 1, 'later sync read');
  const second = await shows(page, ['Edit swim', 'Own bell', 'Signed yoga'], 'delayed revision');
  assert.equal(second.alarms.find((a) => a.id === 'gone').del, 1, 'signed deletion lost');
  assert.equal(second.alarms.length, 4, 'an alarm duplicated');
  assert.deepEqual(second.snd, [1, now - 4 * hour], 'newer sound choice lost');
  // A record written before Clock took in a staged revision carries only timer.adopted.
  const sent = (event, k, p) => {
    const items = new Map(JSON.parse(fixtureCrypto(k, 'decrypt', p, event.content)).items);
    return JSON.parse(items.get('timer') ?? items.get('timer.adopted'));
  };
  const clockWrites = () => writes.filter((event) => event.tags[0][1] === 'lava89:napplet:clock');
  const merged = () => {
    const last = clockWrites().at(-1);
    return !!last && JSON.stringify(live(sent(last, key, pubkey))) === JSON.stringify(live(second));
  };
  // The engine allows one write per record and interval in real Worker time, which the page clock does not move.
  for (let i = 0; i < 45 && !merged(); i++) {
    await page.clock.fastForward(60_100);
    await page.waitForTimeout(2000);
  }
  if (!merged()) {
    const journal = await page.evaluate(() =>
      Object.entries(localStorage)
        .filter(([key]) => /^lkjstr:sync:.*napplet:clock/.test(key))
        .map(([, value]) => {
          const { base, pending, local, ...rest } = JSON.parse(value);
          return JSON.stringify({
            ...rest,
            base: !!base,
            pending: pending?.slice(0, 400),
            local: !!local,
          });
        }),
    );
    throw new Error(
      `Clock did not publish the merged state: ${clockWrites()
        .map((event) => `${event.created_at}:${live(sent(event, key, pubkey))}`)
        .join(' / ')}\n${journal}`,
    );
  }

  // Native storage reload: the same revision is not handed over again and nothing changes.
  const before = await stored(page, pubkey);
  const read = reqs.length;
  await page.reload();
  await page.locator('.tab[data-view="napplet"]').waitFor();
  await wait(() => reqs.length > read, 'reload sync read');
  const third = await shows(page, ['Edit swim', 'Own bell', 'Signed yoga'], 'after reload');
  assert.deepEqual(ids(third), ids(second), 'reload changed the alarms');
  assert.deepEqual(await stored(page, pubkey), before, 'reload rewrote Clock');

  // Account B on the same device gets only its own Timer record; the device import already went to A.
  await page.evaluate(
    ({ pubkey, other }) =>
      localStorage.setItem(
        `lkjstr:relays:${other}`,
        localStorage.getItem(`lkjstr:relays:${pubkey}`),
      ),
    { pubkey, other },
  );
  // B has no layout of its own, so it keeps the tree and its Clock tab. Its first read is withheld while B closes
  // Accounts (where Login led) in that tree; whatever B publishes afterwards must not sign A's napplet targets as B's.
  hold.silent = true;
  await page.locator('.acct').click();
  await page.locator('.menu button', { hasText: 'Add account' }).click();
  const field = page.locator('.view[data-kind="login"]:visible input[type="password"]').first();
  await field.fill(bech32('nsec', otherKey.toString('hex')));
  await field.press('Enter');
  await page.waitForFunction(
    (other) => JSON.parse(localStorage.getItem('lkjstr:account')) === other,
    other,
  );
  const ofB = () => reqs.filter((filter) => filter.authors.includes(other)).length;
  await wait(() => ofB() > 0, 'account B sync read');
  await page.locator('.tab[data-view="account"] > .x').click(); // B's own layout edit, read still out
  await page.waitForTimeout(5_500); // the Worker bounds a read at 5 s of real time
  const withheld = ofB();
  hold.silent = false;
  await wake(page, true);
  await wait(() => ofB() > withheld, 'account B later read');
  await page.locator('.tab[data-view="napplet"]').click();
  const forB = await shows(page, ['B walk'], 'account B');
  const layoutsOfB = () =>
    writes.filter((event) => event.pubkey === other && event.tags[0][1] === 'lava89:wm:wide');
  for (let i = 0; i < 45 && !layoutsOfB().length; i++) {
    await page.clock.fastForward(60_100);
    await page.waitForTimeout(2000);
  }
  assert.ok(layoutsOfB().length, 'account B never published its layout');
  for (const event of layoutsOfB())
    assert.equal(
      JSON.parse(fixtureCrypto(otherKey, 'decrypt', other, event.content)).napplets,
      undefined,
      "account B signed account A's napplet targets",
    );
  assert.deepEqual(ids(forB), ['b-walk'], 'account A data reached account B');
  assert.deepEqual(await stored(page, pubkey), before, 'account B changed account A');

  // Back to A: exactly as it was.
  await page.locator('.acct').click();
  await page.locator('.menu button', { hasText: 'Accounts' }).click();
  await page.locator('.view[data-kind="account"]:visible .arow:not(.on) [data-f="use"]').click();
  await page.waitForFunction(
    (pubkey) => JSON.parse(localStorage.getItem('lkjstr:account')) === pubkey,
    pubkey,
  );
  await page.locator('.tab[data-view="napplet"]').click();
  const back = await shows(page, ['Edit swim', 'Own bell', 'Signed yoga'], 'back to account A');
  assert.deepEqual(ids(back), ids(second), 'switching accounts changed A');
  assert.deepEqual(await stored(page, pubkey), before, 'switching accounts rewrote A');

  // Every write is Clock or the layout, signed by the account whose data it carries; Timer is never rewritten.
  for (const event of writes) assert.notEqual(event.tags[0][1], 'lava89:napplet:timer');
  for (const event of clockWrites()) {
    const own = event.pubkey === pubkey;
    const state = own ? sent(event, key, pubkey) : sent(event, otherKey, other);
    assert.ok(event.pubkey === pubkey || event.pubkey === other, 'unknown writer');
    assert.equal(
      state.alarms.some((a) => a.id === 'b-walk'),
      !own,
      'Clock writes mixed accounts',
    );
  }
  otherKey.fill(0);
  assert.deepEqual(errors, [], errors.join('\n'));
  console.log(
    'ok delayed Timer revision: failed launch read, later read reached Clock (deletion, new alarm, retained edit, own alarm), reload unchanged, account B separate and signs no A target, A unchanged after switch-back',
  );
}
