import assert from 'node:assert/strict';
import { bech32 } from '@scure/base';
import { signed } from '../../scripts/nostr/test-fixture.mjs';
import { third, thirdRef } from './smoke-napplet-sync.mjs';
import { fixtureCrypto, fixtureSign } from './sync-extension-fixture.mjs';

const identifier = 'delayed-layout-identity';
export const delayedNapplet = signed('Delayed layout napplet', '', third.created_at, {
  kind: 35129,
  tags: third.tags.map(([key, val]) => [key, key === 'd' ? identifier : val]),
});
const tlv = (type, data) => Buffer.concat([Buffer.from([type, data.length]), data]);
const delayedRef = bech32.encode(
  'naddr',
  bech32.toWords(
    Buffer.concat([
      tlv(0, Buffer.from(identifier)),
      tlv(2, Buffer.from(delayedNapplet.pubkey, 'hex')),
      tlv(3, Buffer.from('00008939', 'hex')),
    ]),
  ),
  5000,
);
const pane = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
const row = (id, children) => ({ type: 'split', id, dir: 'row', sizes: [0.5, 0.5], children });
export const identityLayout = {
  type: 'split',
  id: 'identity-layout',
  dir: 'col',
  sizes: [0.5, 0.5],
  children: [
    row('identity-top', [
      pane('clock', ['global', 'napplet', 'compose']),
      pane('timer', ['napplet~2']),
    ]),
    row('identity-bottom', [
      pane('external', ['napplet~3', 'applet~legacy']),
      pane('delayed', ['napplet~4']),
    ]),
  ],
};
// A tab saved while lava89 shipped the Timer napplet now runs Clock, which holds its timers (owner, 2026-12-12).
const timerRef =
  'naddr1qqzhg6tdv4eqyg9zcefegjsaql4mzc0kjrq5v0ekqha798e4fdczf2faqmvx03dmsspsgqqq3yusq82u68';
const portable = {
  napplet: { id: 'clock' },
  'napplet~2': { id: 'clock' },
  'napplet~3': { ref: thirdRef },
  'napplet~4': { ref: delayedRef },
};
const privateProbe = 'local-only-layout-fixture';
export const identityStates = {
  ...portable,
  'napplet~2': { ref: timerRef, title: 'Timer' },
  napplet: { ...portable.napplet, title: privateProbe, localField: privateProbe },
  'applet~legacy': { id: 'old-side-loaded-wasm' },
  compose: { text: privateProbe },
};

const tile = (page, tab) => page.locator(`.body[data-view="${tab}"]`);
const app = (page, tab) =>
  tile(page, tab)
    .frameLocator('iframe.napplet-frame')
    .frameLocator('iframe[sandbox="allow-scripts"]');
const assertRunning = async (page) => {
  await app(page, 'napplet')
    .locator('#time')
    .filter({ hasText: /\d/ })
    .waitFor({ timeout: 15_000 });
  await app(page, 'napplet~2')
    .locator('#tabT')
    .filter({ hasText: /\S/ })
    .waitFor({ timeout: 15_000 });
  for (const tab of ['napplet~3', 'napplet~4']) {
    const proof = app(page, tab).locator('#third-party');
    await proof.waitFor({ timeout: 15_000 });
    assert.equal(
      await proof.evaluate(async () => window.napplet.storage.getItem('isolated')),
      null,
    );
  }
};
const adopted = (page, id) =>
  page.waitForFunction(
    (id) =>
      Object.keys(localStorage).some(
        (key) =>
          key.startsWith('lkjstr:sync:') &&
          key.endsWith('lava89:wm:wide') &&
          JSON.parse(localStorage.getItem(key)).id === id,
      ),
    id,
  );
const tag = 'lava89:wm:wide';

export async function checkNappletIdentitySync({
  device,
  closes,
  writes,
  records,
  wait,
  wake,
  key,
  pubkey,
  delayed,
  baseline,
}) {
  const a = await device(1440, 'identity-a');
  await wait(() => closes.length === 1, 'A layout read did not close');
  await a.clock.install();
  await a.locator('.tab[data-view="napplet"]').click();
  await assertRunning(a);
  // Use an ordinary local edit to produce a real layout sync event. The selected tab stays on the device
  // (bd2a24a92), so move Clock before Global in its tile: the order is shared, and the first tab is what a
  // fresh device shows.
  const strip = (id) => a.locator(`.pane[data-pane="clock"] .tabrow > .tab[data-view="${id}"]`);
  const point = async (id, ratio) => {
    const box = await strip(id).boundingBox();
    assert.ok(box, `tab geometry for ${id}`);
    return { x: box.x + box.width * ratio, y: box.y + box.height * 0.5 };
  };
  const from = await point('napplet', 0.5);
  const to = await point('global', 0.25);
  await a.mouse.move(from.x, from.y);
  await a.mouse.down();
  await a.mouse.move(to.x, to.y, { steps: 8 });
  await a.locator('.layer .drop.caret:visible').waitFor();
  await a.mouse.up();
  await a.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem('lkjstr:layout:main')).children[0].children[0].tabs[0] ===
      'napplet',
  );
  await a.clock.fastForward(60_100);
  await wait(() => writes.length === 1, 'A layout did not publish');
  const first = writes[0];
  const plaintext = fixtureCrypto(key, 'decrypt', pubkey, first.content);
  const record = JSON.parse(plaintext);
  assert.equal(record.version, 1);
  assert.deepEqual(record.layouts[0].children[0].children[0].tabs, [
    'napplet',
    'global',
    'compose',
  ]);
  assert.equal(record.layouts[0].children[0].children[0].active, 'napplet');
  assert.equal(plaintext.includes(privateProbe), false);
  assert.equal(plaintext.includes('old-side-loaded-wasm'), false);
  assert.equal(
    await a.evaluate(
      () => JSON.parse(localStorage.getItem('lkjstr:view:main1:napplet')).localField,
    ),
    privateProbe,
  );

  Object.assign(delayed, { hold: true, reads: 0, deliveries: 0 });
  const b = await device(1440, 'identity-b');
  await adopted(b, first.id);
  if (baseline) {
    assert.deepEqual(Object.keys(record).sort(), ['layouts', 'version']);
    for (const tab of Object.keys(portable))
      await tile(b, tab)
        .locator('.napplet-state')
        .filter({ hasText: 'No napplet was found' })
        .waitFor({ timeout: 5000 });
    assert.equal(delayed.reads, 0, 'baseline started a lookup despite absent identity');
    console.log(
      'ok baseline: A ran four napplets; fresh B adopted the layout and displayed four missing states',
    );
    return;
  }
  assert.deepEqual(record.napplets, [portable, ...Array(8).fill(null)]);
  await assertRunning(b);
  assert.ok(delayed.reads >= 2, 'fresh B never retried the withheld manifest');
  assert.ok(delayed.deliveries > 0 && delayed.deliveries < delayed.reads);
  const tree = await b.evaluate(() => JSON.parse(localStorage.getItem('lkjstr:layout:main')));
  assert.deepEqual(tree, record.layouts[0]);
  await b.clock.install();
  await b.clock.fastForward(60_100);
  await b.reload();
  await wait(() => closes.length === 3, 'B reload did not close its read');
  await assertRunning(b);

  const put = (content, at) => {
    const event = fixtureSign(key, {
      kind: 30078,
      pubkey,
      created_at: first.created_at + at,
      tags: [['d', tag]],
      content: fixtureCrypto(key, 'encrypt', pubkey, JSON.stringify(content)),
    });
    records.set(tag, event);
    return event.id;
  };
  // A newer record from an old client keeps known local identities.
  const legacyId = put({ version: 1, layouts: record.layouts }, 1);
  await wake(b, true);
  await adopted(b, legacyId);
  await assertRunning(b);
  const c = await device(1440, 'identity-c');
  await adopted(c, legacyId);
  await tile(c, 'napplet')
    .locator('.napplet-state')
    .filter({ hasText: 'No napplet was found' })
    .waitFor({ timeout: 5000 });
  // Apply identities to already mounted tabs without changing any layout bytes.
  const refreshed = put(record, 2);
  await wake(c);
  await adopted(c, refreshed);
  await assertRunning(c);
  await c.clock.fastForward(60_100);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(writes.length, 1, 'adoption, reload or legacy parsing echoed an EVENT');
  console.log(
    'ok napplet identity: Clock, a saved Timer tab (now Clock) and two external tabs ran after fresh sign-in; delayed lookup recovered, legacy layout adopted, 0 echo EVENT',
  );
}
