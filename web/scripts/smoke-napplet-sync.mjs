// Actual signed first-party artifact and third-party lookalike through the NAP bridge.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bech32 } from '@scure/base';
import { signed } from '../../scripts/nostr/test-fixture.mjs';

export const sample = JSON.parse(
  readFileSync(new URL('../../napplets/manifests.json', import.meta.url)),
).clock;
export const nappletTags = () =>
  Object.values(
    JSON.parse(readFileSync(new URL('../../napplets/manifests.json', import.meta.url))),
  ).map(({ event }) => `lava89:napplet:${event.tags.find(([key]) => key === 'd')[1]}`);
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
export function fixtureDist(root, relay) {
  const dir = mkdtempSync(join(root, 'tmp/napplet-sync-'));
  cpSync(join(root, 'dist'), dir, { recursive: true });
  writeFileSync(join(dir, `fixture-${digest}.txt`), html);
  const hook = `const fixtureFetch = self.fetch.bind(self); self.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input, location);
    if (url.pathname === '/${digest}') return fixtureFetch(new Request(location.origin + '/fixture-${digest}.txt', input));
    return fixtureFetch(input, init);
  }; const FixtureSocket = WebSocket; self.WebSocket = class extends FixtureSocket {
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
const body = (page) =>
  page
    .frameLocator('iframe.napplet-frame:visible')
    .frameLocator('iframe[sandbox="allow-scripts"]')
    .locator('body');
async function storage(page, op, ...args) {
  const frame = body(page);
  await frame.waitFor();
  return frame.evaluate(async (_, { op, args }) => window.napplet.storage[op](...args), {
    op,
    args,
  });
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
