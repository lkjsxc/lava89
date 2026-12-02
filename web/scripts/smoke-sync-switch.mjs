import assert from 'node:assert/strict';

const calls = (page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem('sync-fixture-calls') ?? '{}'));
const tab = (page, name) => page.locator(`.tab[data-view="${name}"]`).click();
const checkbox = (page) => page.locator('[data-entry="relaySync"] input[type="checkbox"]');
const settle = () => new Promise((resolve) => setTimeout(resolve, 500));
const switchState = (page, checked, disabled) =>
  page.waitForFunction(
    ({ checked, disabled }) => {
      const input = document.querySelector('[data-entry="relaySync"] input[type="checkbox"]');
      return input?.checked === checked && input.disabled === disabled;
    },
    { checked, disabled },
  );
const preference = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('lkjstr:settings') ?? '{}').relaySync);

export async function checkSyncSwitch({ device, reqs, closes, writes, syncTraffic, wait, wake }) {
  const page = await device(1440, 'switch', true, 'extension');
  await wait(() => reqs.length === 1 && closes.length === 1, 'initial read');
  await tab(page, 'settings');
  await switchState(page, true, false);
  assert.equal(await preference(page), undefined, 'on is the default, not a seeded preference');

  await checkbox(page).uncheck();
  await switchState(page, false, false);
  assert.equal(await preference(page), false);
  const before = await calls(page);
  const trafficBefore = syncTraffic.slice();
  await page.clock.install({ time: Date.now() - 1_000_000 });
  await tab(page, 'bookmarks');
  await wake(page, true);
  await settle();
  assert.deepEqual(syncTraffic, trafficBefore, 'off edit/wake sent sync traffic');
  const offWake = await calls(page);
  assert.deepEqual(offWake, before, 'off edit/wake invoked signer');

  await page.reload();
  await page.locator('.acct:not(.out)').waitFor();
  await page.locator('.tab[data-view="settings"]').waitFor();
  await tab(page, 'settings');
  await switchState(page, false, false);
  assert.equal(await preference(page), false);
  await tab(page, 'home');
  await page.clock.fastForward(60_100);
  await settle();
  assert.deepEqual(syncTraffic, trafficBefore, 'off reload/edit sent sync traffic');
  const offReload = await calls(page);
  assert.deepEqual(offReload, before, 'off reload/edit invoked signer');

  await tab(page, 'settings');
  await checkbox(page).check();
  await switchState(page, true, false);
  assert.notEqual(await preference(page), false);
  await wait(() => reqs.length === 2 && closes.length === 2, 'reenable must read');
  assert.equal(writes.length, 0, 'reenable wrote before quiet interval');
  await tab(page, 'global');
  await page.clock.fastForward(60_100);
  await wait(() => writes.length === 1, 'reenable did not publish after read');
  assert.deepEqual(syncTraffic.slice(trafficBefore.length), ['REQ', 'CLOSE', 'EVENT']);
  const after = await calls(page);
  assert.equal((after.encrypt ?? 0) - (before.encrypt ?? 0), 1);
  assert.equal((after.signEvent ?? 0) - (before.signEvent ?? 0), 1);
  assert.equal(writes[0].tags[0][1], 'lava89:wm:wide');

  const unsupported = await device(1440, 'unsupported-off', false, 'unsupported');
  await tab(unsupported, 'settings');
  await switchState(unsupported, false, true);
  assert.deepEqual(await calls(unsupported), { getPublicKey: 1 });
  assert.equal(reqs.length, 2);
  assert.equal(writes.length, 1);
  console.log(JSON.stringify({ before, offWake, offReload, after, traffic: syncTraffic }));
  console.log(
    'ok sync switch: default on, off edit/wake/reload silent, on read before write, unsupported disabled',
  );
}
