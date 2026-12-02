import assert from 'node:assert/strict';
import { storage } from './smoke-napplet-sync.mjs';

const sandbox = (page) =>
  page.frameLocator('iframe.napplet-frame:visible').frameLocator('iframe[sandbox="allow-scripts"]');
const timerTab = (page) => page.locator('.tab[data-view="napplet"]');
const otherTab = (page) => page.locator('.tab[data-view="global"]');

async function section(frame, expected, lifecycle) {
  const tabs = expected === 'a' ? { selected: 'A', other: 'T' } : { selected: 'T', other: 'A' };
  await frame
    .locator(`#tab${tabs.selected}[aria-selected="true"]`)
    .waitFor({ timeout: 5000 })
    .catch((cause) => {
      throw Error(`${lifecycle}: expected ${expected === 'a' ? 'Alarms' : 'Timers'}`, { cause });
    });
  assert.equal(await frame.locator(`#tab${tabs.other}`).getAttribute('aria-selected'), 'false');
  assert.equal(await frame.locator('#app').getAttribute('data-tab'), expected);
  assert.equal(await frame.locator(`#p${tabs.selected}`).isVisible(), true);
  assert.equal(await frame.locator(`#p${tabs.other}`).isVisible(), false);
}

async function visibility(page, frame, hidden) {
  const change = (_, value) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: value ? 'hidden' : 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  // Headless Chromium keeps every page visible. Drive the actual handlers in both documents.
  await page.locator('body').evaluate(change, hidden);
  await frame.locator('body').evaluate(change, hidden);
}

async function received(page, frame, name) {
  await frame.locator('#app').waitFor();
  await page.waitForFunction(
    (text) =>
      Object.keys(localStorage).some(
        (key) => key.includes('napplet-shared:') && localStorage.getItem(key)?.includes(text),
      ),
    name,
  );
  // The Timer polls storage every 15 seconds while visible.
  await page.clock.fastForward(15_100);
  await frame.locator('#aList .card').filter({ hasText: name }).waitFor({ state: 'attached' });
}

export async function checkTimerSection({ device, reqs, closes, writes, wait, wake }, errors) {
  const a = await device(390, 'timer-section-a');
  const b = await device(390, 'timer-section-b');
  const frame = sandbox(a);
  const peer = sandbox(b);
  await wait(() => reqs.length === 2 && closes.length === 2, 'Timer startup sync reads');
  await section(frame, 't', 'empty Timer');
  await frame.locator('#tabA').click();
  await section(frame, 'a', 'explicit choice');

  const marker = frame.locator('#app');
  await marker.evaluate((app) => {
    app.dataset.probe = 'same-document';
  });
  await otherTab(a).click();
  await timerTab(a).click();
  await section(frame, 'a', 'tab switch');
  assert.equal(await marker.getAttribute('data-probe'), 'same-document');

  await visibility(a, frame, true);
  await a.clock.fastForward(2000);
  await visibility(a, frame, false);
  await section(frame, 'a', 'visibility resume');
  assert.equal(await marker.getAttribute('data-probe'), 'same-document');

  await a.setViewportSize({ width: 1440, height: 850 });
  await frame.locator('#pT').waitFor();
  await frame.locator('#pA').waitFor();
  await a.setViewportSize({ width: 390, height: 850 });
  await section(frame, 'a', 'narrow to wide to narrow');
  assert.equal(await marker.getAttribute('data-probe'), 'same-document');

  const outer = a.locator('iframe.napplet-frame');
  await otherTab(a).click();
  assert.equal(await outer.count(), 1);
  await a.clock.fastForward(601_000);
  await outer.waitFor({ state: 'detached' });
  await timerTab(a).click();
  await section(frame, 'a', 'keep-alive expiry');
  assert.equal(await marker.getAttribute('data-probe'), null);
  await a.reload();
  await section(frame, 'a', 'page reload');
  await section(peer, 't', 'independent device before sync');
  assert.equal(writes.length, 0, 'section choice must not publish a sync record');
  assert.deepEqual(await storage(a, 'keys'), []);

  await peer.locator('#tabA').click();
  const name = 'Alarm from the second device';
  const { at, due } = await b.evaluate(() => {
    const time = new Date(Date.now() + 45 * 60_000);
    time.setSeconds(0, 0);
    return { at: time.toTimeString().slice(0, 5), due: time.getTime() };
  });
  await peer.locator('#aTime').fill(at);
  await peer.locator('#aName').fill(name);
  await peer.locator('#aGo').click();
  await peer.locator('#tabT').click();
  await received(b, peer, name);
  await b.clock.fastForward(60_100);
  await wait(() => writes.length === 1, 'second device Timer sync write');
  assert.deepEqual(writes[0].tags, [['d', 'lava89:napplet:timer']]);
  await wake(a, true);
  await received(a, frame, name);
  await section(frame, 'a', 'remote storage update');
  await section(peer, 't', 'independent device after sync');
  assert.deepEqual(await storage(a, 'keys'), ['timer']);

  const c = await device(390, 'timer-section-fresh');
  const fresh = sandbox(c);
  await received(c, fresh, name);
  await section(fresh, 'a', 'enabled alarm with no saved choice');
  await c.setViewportSize({ width: 1440, height: 850 });
  await fresh.locator('.chip').first().click();
  await c.setViewportSize({ width: 390, height: 850 });
  await section(fresh, 't', 'running timer takes default precedence');

  await frame.locator('#tabT').click();
  await section(frame, 't', 'explicit Timers with an enabled alarm');
  const now = await a.evaluate(() => Date.now());
  assert.ok(due > now, 'expected the fixture alarm to be in the future');
  await a.clock.fastForward(due - now + 1500);
  const ring = frame.locator('#ring .ringcard').filter({ hasText: name });
  await ring.waitFor();
  await section(frame, 'a', 'ringing alarm');
  await ring.getByRole('button', { name: 'Stop', exact: true }).click();
  await section(frame, 't', 'previous choice after ringing');
  assert.deepEqual(errors, [], errors.join('\n'));
  console.log('ok Timer section across tab, resume, expiry, reload, resize, sync and ringing');
}
