// Actual signed first-party artifact and third-party lookalike through the NAP bridge.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bech32 } from '@scure/base';
import { signed } from '../../scripts/nostr/test-fixture.mjs';
import { checkStopwatchSync } from './smoke-clock-stopwatch.mjs';

export const samples = JSON.parse(
  readFileSync(new URL('../../napplets/manifests.json', import.meta.url)),
);
export const nappletTags = () =>
  Object.values(samples).map(
    ({ event }) => `lava89:napplet:${event.tags.find(([key]) => key === 'd')[1]}`,
  );
const html = '<!doctype html><body><p id="third-party">Third-party storage probe</p></body>';
const digest = createHash('sha256').update(html).digest('hex');
export const third = signed('Storage probe', '', Math.floor(Date.now() / 1000), {
  kind: 35129,
  // Deliberately the same d as the first-party Clock, different publisher.
  tags: [
    ['d', 'clock'],
    ['title', 'Storage probe'],
    ['x', digest],
    ['server', 'https://blossom.fixture.example'],
  ],
});
export const thirdRef = bech32.encode(
  'nevent',
  bech32.toWords(Buffer.concat([Buffer.from([0, 32]), Buffer.from(third.id, 'hex')])),
  5000,
);
/** `slowReads`: a check holds a read open while it drags, which on a busy host outlasts the Worker's own five seconds. */
export function fixtureDist(root, relay, slowReads = false) {
  const dir = mkdtempSync(join(root, 'tmp/napplet-sync-'));
  cpSync(join(root, 'dist'), dir, { recursive: true });
  writeFileSync(join(dir, `fixture-${digest}.txt`), html);
  const hashes = [digest];
  const hook = `const fixtureFetch = self.fetch.bind(self); self.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input, location);
    const hash = url.pathname.slice(1);
    if (${JSON.stringify(hashes)}.includes(hash)) return fixtureFetch(new Request(location.origin + '/fixture-' + hash + '.txt', input));
    return fixtureFetch(input, init);
  }; ${slowReads ? 'const fixtureTimeout = self.setTimeout.bind(self); self.setTimeout = (run, ms, ...args) => fixtureTimeout(run, ms === 5000 ? 60000 : ms, ...args);' : ''}
  const FixtureSocket = WebSocket; self.WebSocket = class extends FixtureSocket {
    constructor(url, protocols) { if (new URL(url).origin !== '${relay}') throw new Error('Public relay blocked'); super(url, protocols); }
  };`;
  for (const name of readdirSync(dir).filter((n) =>
    /^engine-(shared|worker)-[a-f0-9]{16}\.js$/.test(n),
  )) {
    const path = join(dir, name);
    writeFileSync(path, `${hook}\n${readFileSync(path, 'utf8')}`);
  }
  return { dir, close: () => rmSync(dir, { recursive: true, force: true }) };
}
const sandbox = (page) =>
  page.frameLocator('iframe.napplet-frame:visible').frameLocator('iframe[sandbox="allow-scripts"]');
export async function storage(page, op, ...args) {
  const frame = sandbox(page).locator('body');
  await frame.waitFor();
  return frame.evaluate(async (_, { op, args }) => window.napplet.storage[op](...args), {
    op,
    args,
  });
}

export async function checkTimerSync({ device, reqs, closes, writes, wait, wake }, errors) {
  const a = await device(1440, 'timer-a');
  const b = await device(1440, 'timer-b');
  const source = sandbox(a);
  const target = sandbox(b);
  const timers = '#tList .card';
  const alarms = '#aList .card';
  const identifier = 'lava89:napplet:clock';
  await wait(() => reqs.length === 2 && closes.length === 2, 'Clock startup sync reads');
  for (const filter of reqs) assert.ok(filter['#d'].includes(identifier));
  assert.equal(await storage(b, 'getItem', 'timer'), null);
  assert.equal(await target.locator(timers).count(), 0);
  assert.equal(await target.locator(alarms).count(), 0);

  const field = (id) => source.locator(`#${id}`);
  await source.locator('#tabT').click();
  await field('tDur').fill('bad');
  await field('tGo').click();
  assert.match(await field('tNote').innerText(), /Enter minutes/);
  assert.equal(await source.locator(timers).count(), 0);
  for (const [name, duration, key] of [
    ['Timer by click', '25:30', 'tGo'],
    ['Timer by duration Enter', '26', 'tDur'],
    ['Timer by name Enter', '27', 'tName'],
  ]) {
    await field('tName').fill(name);
    await field('tDur').fill(duration);
    if (key === 'tGo') await field(key).click();
    else await field(key).press('Enter');
    await source.locator(timers).filter({ hasText: name }).waitFor({ timeout: 5000 });
  }
  assert.equal(await field('tNote').innerText(), '');
  await source.locator('#tabA').click();
  await field('aTime').fill('');
  await field('aGo').click();
  assert.equal(await source.locator(alarms).count(), 0);
  const times = await a.evaluate(() =>
    [2, 3, 4].map((hours) => new Date(Date.now() + hours * 3600_000).toTimeString().slice(0, 5)),
  );
  for (const [name, key, at] of [
    ['Alarm by click', 'aGo', times[0]],
    ['Alarm by time Enter', 'aTime', times[1]],
    ['Alarm by name Enter', 'aName', times[2]],
  ]) {
    await field('aName').fill(name);
    await field('aTime').fill(at);
    if (key === 'aGo') await field(key).click();
    else await field(key).press('Enter');
    await source.locator(alarms).filter({ hasText: name }).waitFor({ timeout: 5000 });
  }

  // Bridge writes are asynchronous. Wait for the final state before advancing the sync clock.
  await a.waitForFunction(() =>
    Object.keys(localStorage).some(
      (key) =>
        key.includes('napplet-shared:') &&
        localStorage.getItem(key)?.includes('Alarm by name Enter'),
    ),
  );
  const raw = await storage(a, 'getItem', 'timer');
  const state = JSON.parse(raw);
  assert.deepEqual(
    state.timers.map(({ dur }) => dur),
    [1_530_000, 1_560_000, 1_620_000],
  );
  assert.deepEqual(
    state.alarms.map(({ at }) => at),
    times,
  );
  assert.equal(writes.length, 0, 'Clock wrote before the quiet interval');
  await a.clock.fastForward(60_100);
  await wait(() => writes.length === 1, 'Clock did not publish one coalesced EVENT');
  const [event] = writes;
  assert.equal(event.kind, 30078);
  assert.deepEqual(event.tags, [['d', identifier]]);
  assert.equal(Buffer.from(event.content, 'base64')[0], 2, 'expected NIP-44 v2');
  assert.ok(!event.content.includes('Timer by click') && !event.content.includes('Alarm by click'));

  await wake(b, true);
  await wait(() => reqs.length === 3 && closes.length === 3, 'Clock did not read on wake');
  await b.waitForFunction(() =>
    Object.keys(localStorage).some(
      (key) =>
        key.includes('napplet-shared:') &&
        localStorage.getItem(key)?.includes('Alarm by name Enter'),
    ),
  );
  assert.equal(await storage(b, 'getItem', 'timer'), raw);
  await target.locator('body').evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await target.locator('#tabT').click();
  for (const { name } of state.timers)
    await target.locator(timers).filter({ hasText: name }).waitFor({ timeout: 5000 });
  await target.locator('#tabA').click();
  for (const { name } of state.alarms)
    await target.locator(alarms).filter({ hasText: name }).waitFor({ timeout: 5000 });
  assert.equal(writes.length, 1, 'remote apply echoed a write');
  assert.deepEqual(errors, [], errors.join('\n'));
  await checkStopwatchSync({ a, b, writes, wait, wake, storage, timerValue: raw }, errors);
  console.log(
    'ok Clock timers and alarms in the sandbox: click and Enter; two clients synced them via NIP-44 v2',
  );
}
export async function checkNappletSync({ device, reqs, closes, writes, wait, wake }) {
  const a = await device(1440, 'napplet-a');
  const b = await device(1440, 'napplet-b');
  await wait(() => reqs.length === 2 && closes.length === 2, 'napplet startup sync reads');
  assert.ok(reqs[0]['#d'].includes('lava89:napplet:clock'));
  assert.equal(await storage(b, 'getItem', 'sync-probe'), null);
  await a.clock.install();
  for (let i = 0; i < 10; i++) await storage(a, 'setItem', 'sync-probe', `value-${i}`);
  assert.equal(writes.length, 0, 'napplet wrote before quiet interval');
  await a.clock.fastForward(60_100);
  await wait(() => writes.length === 1, 'ten napplet edits did not produce one EVENT');
  assert.deepEqual(writes[0].tags, [['d', 'lava89:napplet:clock']]);
  assert.equal(Buffer.from(writes[0].content, 'base64')[0], 2);
  assert.ok(!writes[0].content.includes('value-9'));
  await wake(b);
  await wait(() => reqs.length === 3 && closes.length === 3, 'B did not read on wake');
  await b.waitForFunction(() =>
    Object.keys(localStorage).some(
      (k) => k.includes('napplet-shared:') && localStorage.getItem(k)?.includes('value-9'),
    ),
  );
  assert.equal(await storage(b, 'getItem', 'sync-probe'), 'value-9');
  assert.equal(writes.length, 1, 'remote apply echoed a write');
  const outsider = await device(1440, 'third-party');
  await wait(() => reqs.length === 4 && closes.length === 4, 'third-party device startup');
  await outsider.clock.install();
  await storage(outsider, 'setItem', 'sync-probe', 'third-party');
  assert.equal(await storage(outsider, 'getItem', 'sync-probe'), 'third-party');
  await outsider.clock.fastForward(60_100);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(writes.length, 1, 'third-party storage sent a sync EVENT');
  const off = await device(1440, 'napplet-off', false);
  await off.clock.install();
  await storage(off, 'setItem', 'sync-probe', 'local-only');
  assert.equal(await storage(off, 'getItem', 'sync-probe'), 'local-only');
  await off.clock.fastForward(60_100);
  await wake(off, true);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(reqs.length, 4, 'opt-out sent a sync read');
  assert.equal(writes.length, 1, 'opt-out sent a sync EVENT');
  console.log(
    'ok napplet sync: ten writes -> one NIP-44 EVENT; B converged on next read; third-party and opt-out zero EVENT',
  );
}
