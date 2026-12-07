// Linux, headed Chromium under Xvfb. Pass RELEASE_DIST, fixture unix time,
// phase minutes (default 10), and second-degree list width (default 560).
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises';
import { tmpdir, loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { launchLifecycleChromium } from '../../web/scripts/lifecycle-browser.mjs';
import { commitRailHistory } from '../../web/scripts/smoke-rail-history.mjs';
import { startRelay } from '../experience-bench/relay.mjs';
import { serveBuild } from '../experience-bench/browser.mjs';
import { fixture } from './fixture.mjs';
import { triggers } from './triggers.mjs';
import { threads, difference, observePage, installAccount } from './observe.mjs';

const [distArg, time, length = '10', listWidth = '560'] = process.argv.slice(2);
const stamp = Number(time), minutes = Number(length), width = Number(listWidth);
assert(distArg && Number.isSafeInteger(stamp) && stamp > 0 && minutes > 0 && minutes <= 60);
assert(Number.isInteger(width) && width >= 0 && width <= 1000);
const dist = resolve(distArg);
const log = data => console.log(JSON.stringify(data));
const harness = createHash('sha256');
for (const path of ['run.mjs', 'fixture.mjs', 'observe.mjs', 'triggers.mjs', '../experience-bench/relay.mjs']) {
  harness.update(await readFile(new URL(path, import.meta.url)));
}
const harnessHash = harness.digest('hex');
const seeds = fixture(stamp, width);
const profile = await mkdtemp(join(tmpdir(), 'lava89-idle-'));
let relay, server, native, browser, arrivals;
let cdp, context, page;
async function openBrowser() {
  native = await launchLifecycleChromium(profile, chromium.executablePath());
  browser = await native.connect();
  cdp = await browser.newBrowserCDPSession();
  context = browser.contexts()[0];
  await context.addInitScript(observePage);
  await context.addInitScript(installAccount, { base: server.base, account: seeds.account, profileTarget: seeds.profileTarget, relays: relay.relays });
  page = context.pages()[0];
  await page.setViewportSize({ width: 1440, height: 900 });
}
try {
  relay = await startRelay(seeds, { replayMs: [30, 160], eoseMs: [60, 300] });
  server = await serveBuild(dist, relay.url);
  await openBrowser();
  await page.goto(server.base);
  log({ stage: 'sign-in' });
  await page.locator('.acct.out').click();
  await page.locator('[data-f="extension"]:visible').click();
  await page.locator('.acct:not(.out)').waitFor();
  log({ stage: 'seed' });
  const stored = await commitRailHistory(page, seeds.records, { sample: [seeds.initial[0].id, seeds.initial.at(-1).id] });
  assert(stored.retained && stored.committed >= seeds.records.length);
  // The warm store supplies the fixture rows. Keep the relay connected without
  // replaying history during the quiet control, then enable ordinary replay.
  relay.mute(true);
  await browser.close();
  await native.close();
  browser = native = undefined;
  await openBrowser();
  await page.goto(server.base);
  log({ stage: 'warm-reload' });
  const ready = p => p.locator('.view[data-kind="global"]:visible .list > .note').nth(10).waitFor({ timeout: 90000 });
  async function stats(p) {
    if (!p) return;
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      const res = await p.waitForFunction(() => window.idlePort?.ready && window.idlePort.rows > 0,
        undefined, { polling: 100, timeout: Math.max(1, deadline - Date.now()) });
      await res.dispose();
      const sample = await p.evaluate(() => window.idlePort.ready && window.idlePort.rows
        ? window.idleStats() : null);
      if (sample) return sample;
    }
    throw Error('No ready Worker port returned Stats');
  }
  await ready(page);
  await page.locator('.acct:not(.out)').waitFor();
  const tileKinds = p => p.locator('.tab.active:visible').evaluateAll(tabs =>
    tabs.map(t => t.dataset.view.split('~')[0]).sort());
  const tiles = ['global', 'home', 'notifications', 'profile'];
  assert.deepEqual(await tileKinds(page), tiles);
  const assets = {};
  for (const f of await readdir(dist)) if (/^app-.*\.js$|^engine-.*\.wasm$/.test(f))
    assets[f] = createHash('sha256').update(await readFile(join(dist, f))).digest('hex');
  const { eventsStored, counters, traffic } = await stats(page);
  assert(eventsStored >= 2000, 'The warm Worker must have restored the committed event fixture');
  log({ setup: true, version: browser.version(), assets, harnessHash, digest: seeds.digest, stored, eventsStored, width, stamp, minutes,
    counters, traffic, load: loadavg(), started: new Date().toISOString() });
  const visibility = p => p.evaluate(() => document.visibilityState);
  let peer, offered = 0;
  async function measure(mode, ms, onStart) {
    const hidden = await visibility(page) === 'hidden';
    const peerState = peer && await visibility(peer);
    const probe = peer ?? (hidden ? undefined : page);
    let before = await stats(probe);
    const end = Date.now() + ms;
    while (Date.now() < end - 100) {
      const old = await threads(cdp), tick = performance.now();
      const offeredBefore = offered;
      const bytesBefore = relay.observer.payloadBytes();
      const framesBefore = relay.observer.frameCounts();
      onStart?.();
      onStart = undefined;
      await sleep(Math.max(0, Math.min(60000, end - Date.now())));
      const now = await threads(cdp), elapsed = performance.now() - tick;
      const bytesAfter = relay.observer.payloadBytes();
      const framesAfter = relay.observer.frameCounts();
      const after = await stats(probe);
      if (after) {
        assert(Object.entries(after.phases).every(([k, v]) => v.calls >= before.phases[k].calls),
          'Worker phase counters reset during the CPU sample');
      }
      const phases = after && Object.fromEntries(Object.entries(after.phases).map(([k, v]) =>
        [k, { calls: v.calls - before.phases[k].calls, elapsedMs: v.elapsedMs - before.phases[k].elapsedMs }]));
      const messages = after && Object.fromEntries(Object.entries(after.messages).map(([k, n]) =>
        [k, n - (before.messages[k] ?? 0)]).filter(([, n]) => n > 0));
      log({ mode, elapsed, visibility: hidden ? 'hidden' : 'visible', peer: peerState,
        offered: offered - offeredBefore, eventFrames: framesAfter.eventFrames - framesBefore.eventFrames,
        relayBytes: bytesAfter.outboundBytes - bytesBefore.outboundBytes, requests: framesAfter.requests - framesBefore.requests,
        eventsStored: after?.eventsStored, ...difference(old, now), phases, messages,
        portGeneration: after && { before: before.generation, after: after.generation },
        counters: after?.counters && { before: before.counters, after: after.counters },
        traffic: after?.traffic && { before: before.traffic, after: after.traffic }, load: loadavg() });
      before = after;
    }
    log({ triggerMode: mode, ...(await triggers(cdp)) });
  }
  await sleep(10000);
  await measure('visible-quiet', Math.min(1, minutes) * 60000);
  relay.mute(false);
  // A steady feed plus a minute-boundary catch-up across both relay routes.
  let pulse = 0;
  arrivals = setInterval(() => {
    const batch = ++pulse % 30 === 0 ? 64 : 1;
    relay.arrivals(Array.from({ length: batch }, () => seeds.arrival(offered++)));
  }, 2000);
  await measure('visible-arrivals', minutes * 60000);
  const blank = await context.newPage();
  await blank.bringToFront();
  assert.equal(await visibility(page), 'hidden');
  await measure('hidden-arrivals', minutes * 60000);
  peer = await context.newPage();
  await peer.goto(server.base);
  await peer.bringToFront();
  await ready(peer);
  await peer.locator('.acct:not(.out)').waitFor();
  const peerTiles = await tileKinds(peer);
  assert.deepEqual(peerTiles, tiles);
  log({ stage: 'peer-ready', tiles: peerTiles });
  assert.equal(await visibility(page), 'hidden');
  assert.equal(await visibility(peer), 'visible');
  await measure('two-pages-arrivals', minutes * 60000);
  clearInterval(arrivals);
  await peer.close();
  peer = undefined;
  await blank.close();
  await page.bringToFront();
  assert.equal(await visibility(page), 'visible');
  // Short catch-up control. Sign outside the browser CPU sample and spread
  // batches across event-loop turns. The release decides actual wire fan-out.
  const burst = Array.from({ length: 384 }, (_, i) => seeds.arrival(offered + i, ' x'.repeat(960)));
  await measure('visible-catch-up', 30000, () => {
    let sent = 0;
    arrivals = setInterval(() => {
      const batch = burst.slice(sent, sent + 48);
      relay.arrivals(batch);
      sent += batch.length;
      offered += batch.length;
      if (sent === burst.length) clearInterval(arrivals);
    }, 125);
  });
  const fresh = seeds.arrival(offered);
  relay.arrivals([fresh]);
  const feed = page.locator('.view[data-kind="global"]:visible');
  const target = feed.locator('.note[data-key="' + fresh.id + '"]').first();
  const jump = feed.locator('button.fresh:visible').first();
  const deadline = Date.now() + 90000;
  let jumps = 0;
  while (Date.now() < deadline && !await target.isVisible()) {
    if (await jump.isVisible()) { await jump.click(); jumps++; }
    await sleep(250);
  }
  assert(await target.isVisible(), 'Expected post-idle fixture row in the visible Global tile');
  log({ complete: true, offered, freshRowAfterReturn: true, jumpsAfterMeasure: jumps, finished: new Date().toISOString() });
} finally {
  clearInterval(arrivals);
  try { await browser?.close(); } finally {
    try { await native?.close(); } finally {
      try { await server?.close(); } finally {
        try { await relay?.close(); } finally { await rm(profile, { recursive: true, force: true }); }
      }
    }
  }
}
