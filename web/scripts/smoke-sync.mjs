// One loopback relay, three independent device profiles and an opted-out profile.
// The throwaway fixture key remains in this process and the test accounts.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createECDH, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { chromium, firefox } from 'playwright-core';
import bundle from 'playwright-core/lib/utilsBundle';
import { browserTmp } from './browser-tmp.ts';
import { buildShellCache } from './shell-cache.ts';
import { checkIdlePeer } from './smoke-idle-peer.mjs';
import { checkLaunchNewTab } from './smoke-launch-new-tab.mjs';
import { checkLayoutRevert } from './smoke-layout-revert.mjs';
import { checkLayoutSizes } from './smoke-layout-sizes.mjs';
import {
  checkNappletIdentitySync,
  delayedNapplet,
  identityLayout,
  identityStates,
} from './smoke-napplet-identity.mjs';
import {
  checkNappletSync,
  checkTimerSync,
  fixtureDist,
  nappletTags,
  samples,
  third,
  thirdRef,
} from './smoke-napplet-sync.mjs';
import { checkResizeSync } from './smoke-resize-sync.mjs';
import { checkSignerSync } from './smoke-sync-signers.mjs';
import { checkSyncStatus } from './smoke-sync-status.mjs';
import { checkSyncSwitch } from './smoke-sync-switch.mjs';
import { checkTabDup } from './smoke-sync-tab-dup.mjs';
import { checkTimerDelayed, delayedTimerSeed, seedDelayedTimer } from './smoke-timer-delayed.mjs';
import {
  checkTimerLocal,
  localTimerSeed,
  seedLocalTimer,
  syncedTimerRecord,
} from './smoke-timer-local.mjs';
import { checkTimerSection } from './smoke-timer-section.mjs';
import { bech32 } from './smoke-visitors.mjs';
import { checkWmGestures } from './smoke-wm-gestures.mjs';
import { fixtureCrypto, installSyncSigner } from './sync-extension-fixture.mjs';

const idlePeerMode = process.argv.find((arg) => arg.startsWith('--idle-peer='))?.slice(12);
const timerSectionMode = process.argv.includes('--timer-section');
const timerLocalMode = process.argv.includes('--timer-local');
const timerDelayedMode = process.argv.includes('--timer-delayed');
const timerMode =
  timerSectionMode || timerLocalMode || timerDelayedMode || process.argv.includes('--timer');
const nappletMode = timerMode || process.argv.includes('--napplet');
const identityBaseline = process.argv.includes('--identity-baseline');
const identityMode = identityBaseline || process.argv.includes('--napplet-identity');
const sampleId = 'clock';
const sample = samples[sampleId];
const manifests = identityMode ? [third, delayedNapplet] : timerMode ? [sample.event] : [third];
const statusMode = process.argv.includes('--status');
const switchMode = statusMode || process.argv.includes('--switch');
const launchWidth = Number(
  process.argv.find((arg) => arg.startsWith('--launch-width='))?.slice(15),
);
const launchMode = launchWidth === 390 || launchWidth === 1440;
const tabDupMode = process.argv.includes('--tab-dup');
const layoutMode =
  process.argv.includes('--layout-sizes') || process.argv.includes('--layout-baseline');
const gestureMode = process.argv.includes('--wm-gestures');
const revertMode = process.argv.includes('--layout-revert');
const resizeMode = gestureMode || revertMode || process.argv.includes('--resize-sync');
const browserType = process.argv.includes('--firefox') ? firefox : chromium;
const dedicated = process.argv.includes('--dedicated');
const signerMode =
  tabDupMode || layoutMode || launchMode || switchMode || process.argv.includes('--signers');
// Clock also reads the Timer handover, which has no separate catalog entry.
const tags = (scope) => [...nappletTags(), 'lava89:napplet:timer', `lava89:wm:${scope}`].sort();

const root = new URL('../../', import.meta.url).pathname;
process.chdir(root);
process.env.TMPDIR = browserTmp(resolve(root, 'tmp/sync-browser'));
const key = randomBytes(32);
const ecdh = createECDH('secp256k1');
ecdh.setPrivateKey(key);
const pubkey = ecdh.getPublicKey('hex', 'compressed').slice(2);
const nsec = bech32('nsec', key.toString('hex'));
const timerSeed = timerLocalMode ? localTimerSeed() : undefined;
const delayedSeed = timerDelayedMode ? delayedTimerSeed(pubkey) : undefined;
const server = createServer();
const ws = new bundle.wsServer({ server });
const records = new Map();
if (timerLocalMode) records.set('lava89:napplet:timer', syncedTimerRecord(key, pubkey, Date.now()));
if (!signerMode && !identityMode && !resizeMode && !timerLocalMode && !timerDelayedMode)
  key.fill(0);
const reqs = [],
  closes = [],
  writes = [],
  syncTraffic = [];
// on: withhold the end of the stored sync records (a pass that does not finish); silent: withhold the records too.
const hold = { on: false, silent: false };
const resizeRelay = { nextRead: undefined, nextWrite: undefined };
const delayed = { hold: false, reads: 0, deliveries: 0 };
const clients = new Set();
const syncSubs = new Set();
const traffic = [];
let socketId = 0;
ws.on('connection', (socket, request) => {
  const peer = request.url;
  const idSocket = ++socketId;
  const mark = (type, detail) => {
    if (idlePeerMode) traffic.push({ at: Date.now(), peer, socket: idSocket, type, detail });
  };
  mark('open');
  clients.add(socket);
  socket.on('close', () => {
    clients.delete(socket);
    mark('close');
  });
  socket.on('message', (raw) => {
    const [type, id, filter] = JSON.parse(String(raw));
    mark(type, type === 'EVENT' ? { kind: id.kind, at: id.created_at } : id);
    if (type === 'REQ') {
      if (id === 'lava89-sync') {
        reqs.push(filter);
        syncTraffic.push('REQ');
        syncSubs.add(socket);
        if (resizeRelay.nextRead) {
          const receive = resizeRelay.nextRead;
          resizeRelay.nextRead = undefined;
          // Every read has its own socket, so its CLOSE is the one that arrives here.
          receive(
            (events) => {
              assert.equal(socket.readyState, 1, 'the held read ended before its delivery');
              for (const event of events) socket.send(JSON.stringify(['EVENT', id, event]));
              socket.send(JSON.stringify(['EOSE', id]));
            },
            () => !syncSubs.has(socket),
          );
          return;
        }
        for (const event of hold.silent ? [] : records.values())
          if (
            filter.authors.includes(event.pubkey) &&
            filter.kinds.includes(event.kind) &&
            filter['#d'].includes(event.tags[0][1])
          )
            socket.send(JSON.stringify(['EVENT', id, event]));
      }
      if ((nappletMode || identityMode) && id !== 'lava89-sync') {
        for (const manifest of manifests) {
          if (
            filter.ids?.includes(manifest.id) ||
            (filter.kinds?.includes(manifest.kind) &&
              filter.authors?.includes(manifest.pubkey) &&
              (!filter['#d'] ||
                filter['#d'].includes(manifest.tags.find(([key]) => key === 'd')[1])))
          ) {
            if (manifest === delayedNapplet) {
              delayed.reads++;
              if (delayed.hold && delayed.reads === 1) continue;
              delayed.deliveries++;
            }
            socket.send(JSON.stringify(['EVENT', id, manifest]));
          }
        }
      }
      if (!(id === 'lava89-sync' && (hold.on || hold.silent))) {
        const end = () => {
          if (socket.readyState === 1) socket.send(JSON.stringify(['EOSE', id]));
        };
        if (launchMode && id === 'lava89-sync') setTimeout(end, 400);
        else end();
      }
    } else if (type === 'CLOSE' && id === 'lava89-sync') {
      closes.push(id);
      syncTraffic.push('CLOSE');
      syncSubs.delete(socket);
    } else if (type === 'EVENT') {
      // The section check switches workspace tabs. Keep its two local layouts
      // independent so a layout replay cannot navigate either device away from Clock.
      if (id.kind === 30078 && (!timerSectionMode || id.tags[0][1] === 'lava89:napplet:clock')) {
        writes.push(id);
        syncTraffic.push('EVENT');
        const tag = id.tags[0][1];
        const previous = records.get(tag);
        if (
          !previous ||
          id.created_at > previous.created_at ||
          (id.created_at === previous.created_at && id.id < previous.id)
        )
          records.set(tag, id);
      }
      const acknowledge = () => socket.send(JSON.stringify(['OK', id.id, true, 'stored']));
      if (revertMode && id.kind === 30078 && resizeRelay.nextWrite) {
        const holding = resizeRelay.nextWrite;
        resizeRelay.nextWrite = undefined;
        holding(acknowledge);
      } else acknowledge();
    }
  });
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const relay = `ws://127.0.0.1:${server.address().port}`;
const fixture =
  nappletMode || signerMode || identityMode || resizeMode
    ? fixtureDist(root, relay, resizeMode)
    : undefined;
// The push route comes from the real shell, whose cache verifies the fixture's Worker bytes.
if (launchMode && fixture) buildShellCache(fixture.dir);
const app = spawn(
  process.execPath,
  [
    'web/scripts/serve.ts',
    `--dist=${fixture?.dir ?? resolve(root, 'dist')}`,
    '--port=0',
    `--test-relay=${relay}`,
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);
app.stderr.resume();
const contexts = [];
const errors = [];
let browser;
const wait = async (condition, message) => {
  for (let i = 0; i < 200; i++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const sent = writes.map((event) => event.tags[0]?.[1]).join(', ');
  throw new Error(`${message} (EVENTs so far: ${sent || 'none'})`);
};
try {
  const base = await Promise.race([
    once(app.stdout, 'data').then(([data]) => String(data).trim()),
    once(app, 'exit').then(() => {
      throw new Error('fixture app exited');
    }),
  ]);
  browser = await browserType.launch(
    browserType === firefox
      ? {}
      : {
          executablePath:
            process.env.LAVA89_CHROME ??
            (timerMode || revertMode
              ? chromium.executablePath()
              : `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`),
          args: [
            '--no-sandbox',
            '--disable-background-networking',
            ...(launchMode ? ['--disable-back-forward-cache'] : []),
          ],
        },
  );
  async function device(
    width,
    name,
    on = true,
    signer = 'local',
    write = true,
    scheme = 'light',
    initialLayout,
  ) {
    const ctx = await browser.newContext({
      viewport: { width, height: 850 },
      locale: 'en-US',
      colorScheme: scheme,
      hasTouch: resizeMode && width === 390,
    });
    contexts.push(ctx);
    if (revertMode)
      await ctx.addInitScript(() => {
        window.heldLayoutEvents = [];
        window.addEventListener(
          'storage',
          (event) => {
            if (
              !window.holdLayout ||
              (event.key !== 'lkjstr:layout:main' &&
                !event.key?.startsWith('lkjstr:wm:commit:') &&
                !event.key?.startsWith('lkjstr:sync:'))
            )
              return;
            window.heldLayoutEvents.push({ key: event.key, newValue: event.newValue });
            event.stopImmediatePropagation();
          },
          true,
        );
      });
    if (signer !== 'local') await installSyncSigner(ctx, key, pubkey, signer);
    if (timerSeed) await ctx.addInitScript(seedLocalTimer, timerSeed);
    if (delayedSeed) await ctx.addInitScript(seedDelayedTimer, delayedSeed);
    await ctx.route('**/*', (route) =>
      route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
    );
    await ctx.addInitScript(
      ({
        relay,
        pubkey,
        name,
        on,
        nappletMode,
        timerSectionMode,
        signerMode,
        switchMode,
        tabDupMode,
        identitySeed,
        sampleId,
        sample,
        thirdRef,
        write,
        initialLayout,
        dedicated,
      }) => {
        if (window !== window.top) return;
        if (dedicated) Object.defineProperty(window, 'SharedWorker', { value: undefined });
        const put = (key, value) => {
          if (!localStorage.getItem(`lkjstr:${key}`))
            localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
        };
        put('migration', 'owner-audit-1');
        const tile = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
        put('layout:guest', tile('guest', ['login']));
        put(
          'layout:main',
          initialLayout ??
            identitySeed?.layout ??
            (tabDupMode && name !== 'phone'
              ? {
                  type: 'split',
                  id: name,
                  dir: 'row',
                  sizes: [0.6, 0.4],
                  children: [
                    tile(name + '-read', ['global', 'global~2', 'home', 'bookmarks', 'account']),
                    tile(name + '-other', ['docs', 'settings']),
                  ],
                }
              : tile(
                  name,
                  nappletMode
                    ? timerSectionMode
                      ? ['napplet', 'global']
                      : ['napplet']
                    : switchMode
                      ? ['global', 'bookmarks', 'home', 'settings']
                      : signerMode
                        ? ['global', 'bookmarks', 'home', 'napplet']
                        : ['global', 'bookmarks', 'home'],
                )),
        );
        if (identitySeed) {
          for (const [tab, state] of Object.entries(identitySeed.states))
            put(`view:main1:${tab}`, state);
        }
        if (tabDupMode && name !== 'phone')
          put('layout:main:2', tile(name + '-2', ['bookmarks', 'home']));
        if (nappletMode || signerMode)
          put(
            'view:main1:napplet',
            name === 'third-party'
              ? { ref: thirdRef, title: 'Storage probe' }
              : {
                  id: sampleId,
                  ref: sample.reference,
                  title: sample.event.tags.find(([k]) => k === 'title')[1],
                },
          );
        put('settings', { language: 'en', ...(switchMode && on ? {} : { relaySync: on }) });
        const relays = [{ url: relay, read: true, write, search: true }];
        put('relays:', relays);
        put(`relays:${pubkey}`, relays);
      },
      {
        relay: idlePeerMode ? `${relay}/${name}` : relay,
        pubkey,
        name,
        on,
        nappletMode,
        timerSectionMode,
        signerMode,
        switchMode,
        tabDupMode,
        identitySeed:
          identityMode && name === 'identity-a'
            ? { layout: identityLayout, states: identityStates }
            : undefined,
        sampleId,
        sample,
        thirdRef,
        write,
        initialLayout,
        dedicated,
      },
    );
    const page = await ctx.newPage();
    if (timerMode) {
      await page.clock.install();
      page.on('pageerror', (error) => errors.push(`${name}: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() === 'error' || /blocked form submission/i.test(message.text()))
          errors.push(`${name}: ${message.text()}`);
      });
    }
    await page.goto(base);
    const field = page.locator('.view[data-kind="login"]:visible input[type="password"]').first();
    await field.waitFor();
    if (identityMode && name !== 'identity-a')
      assert.deepEqual(
        await page.evaluate(() =>
          Object.keys(localStorage).filter((key) => key.startsWith('lkjstr:view:main1:napplet')),
        ),
        [],
      );
    if (signer === 'local') {
      await field.fill(nsec);
      await field.press('Enter');
    } else await page.locator('.view[data-kind="login"]:visible [data-f="extension"]').click();
    await page.locator('.acct:not(.out)').waitFor();
    await page
      .locator(nappletMode ? '.tab[data-view="napplet"]' : '.tab[data-view="global"]')
      .waitFor();
    return page;
  }
  // Resume after a simulated long hidden period, without restarting the application.
  async function wake(page, installed = false) {
    if (!installed) await page.clock.install();
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.fastForward(600_100);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
  }
  if (idlePeerMode) {
    await checkIdlePeer({
      device,
      wait,
      wake,
      reqs,
      closes,
      writes,
      records,
      traffic,
      relay: resizeRelay,
      mode: idlePeerMode,
    });
  } else if (revertMode) {
    await checkLayoutRevert({
      device,
      wait,
      closes,
      writes,
      relay: resizeRelay,
      browser: browserType.name(),
      dedicated,
    });
  } else if (resizeMode) {
    await (gestureMode ? checkWmGestures : checkResizeSync)({
      device,
      wait,
      wake,
      reqs,
      closes,
      writes,
      relay: resizeRelay,
      decode: (event) =>
        JSON.parse(fixtureCrypto(key, 'decrypt', pubkey, event.content)).layouts[0],
    });
  } else if (layoutMode) {
    await checkLayoutSizes({
      device,
      reqs,
      closes,
      writes,
      wait,
      wake,
      remote: (scope) =>
        JSON.parse(fixtureCrypto(key, 'decrypt', pubkey, records.get('lava89:wm:' + scope).content))
          .layouts[0],
    });
  } else if (identityMode) {
    await checkNappletIdentitySync({
      device,
      closes,
      writes,
      records,
      wait,
      wake,
      key,
      pubkey,
      delayed,
      baseline: identityBaseline,
    });
  } else if (launchMode) {
    await checkLaunchNewTab({
      device,
      base,
      reqs,
      closes,
      writes,
      wait,
      width: launchWidth,
      remote: (tag) => {
        const event = records.get(tag);
        return {
          id: event.id,
          layout: JSON.parse(fixtureCrypto(key, 'decrypt', pubkey, event.content)).layouts[0],
        };
      },
    });
  } else if (statusMode) {
    await checkSyncStatus({ device, reqs, closes, writes, syncTraffic, hold, wait, wake }, browser);
  } else if (tabDupMode) {
    const other = createECDH('secp256k1');
    const npub2 = bech32('npub', other.generateKeys('hex', 'compressed').slice(2));
    await checkTabDup({ device, reqs, closes, writes, records, wait, wake, key, pubkey, npub2 });
  } else if (switchMode) {
    await checkSyncSwitch({ device, reqs, closes, writes, syncTraffic, wait, wake });
  } else if (signerMode) {
    await checkSignerSync({ device, reqs, closes, writes, wait, wake });
  } else if (timerMode) {
    try {
      const check = timerDelayedMode
        ? checkTimerDelayed
        : timerLocalMode
          ? checkTimerLocal
          : timerSectionMode
            ? checkTimerSection
            : checkTimerSync;
      await check(
        {
          device,
          reqs,
          closes,
          writes,
          wait,
          wake,
          key,
          pubkey,
          seed: timerSeed,
          hold,
          records,
        },
        errors,
      );
    } catch (error) {
      for (const ctx of contexts) {
        for (const page of ctx.pages()) {
          const view = page.locator('.view[data-kind="napplet"]:visible');
          console.error('Clock view', await view.allTextContents());
        }
      }
      if (errors.length) console.error(errors.join('\n'));
      throw error;
    }
  } else if (nappletMode) {
    await checkNappletSync({ device, reqs, closes, writes, wait, wake });
  } else {
    const a = await device(1440, 'wide-a');
    await wait(
      () => reqs.length === 1 && closes.length === 1,
      'first start did not send one closed REQ',
    );
    assert.deepEqual(reqs[0], {
      authors: [pubkey],
      kinds: [30078],
      '#d': tags('wide'),
      limit: tags('wide').length * 4,
    });
    const b = await device(1440, 'wide-b');
    await wait(
      () => reqs.length === 2 && closes.length === 2,
      'second start did not send one closed REQ',
    );
    const phone = await device(390, 'phone');
    await wait(
      () => reqs.length === 3 && closes.length === 3,
      'phone start did not send one closed REQ',
    );
    assert.deepEqual(reqs[2]['#d'], tags('phone'));
    assert.equal(writes.length, 0);
    await a.clock.install();
    for (let i = 0; i < 10; i++)
      await a.locator(`.tab[data-view="${['bookmarks', 'home', 'global'][i % 3]}"]`).click();
    await a.clock.fastForward(60_100);
    assert.equal(writes.length, 0, 'local selections published');
    await a.locator('.tab[data-view="home"]').click({ button: 'middle' });
    await a.clock.fastForward(60_100);
    await wait(() => writes.length === 1, 'structural edit did not publish');
    assert.equal(reqs.length, 4, 'a due write did not read first');
    const event = writes[0];
    assert.equal(event.pubkey, pubkey);
    assert.deepEqual(event.tags, [['d', 'lava89:wm:wide']]);
    assert.equal(Buffer.from(event.content, 'base64')[0], 2, 'not NIP-44 v2');
    assert.ok(event.content.length <= 32 * 1024);
    assert.ok(!event.content.includes('wide-a') && !event.content.includes('bookmarks'));
    assert.throws(() => JSON.parse(event.content));
    await wake(b);
    await wait(() => reqs.length === 5 && closes.length === 5, 'wide resume did not read once');
    await b.waitForFunction(
      () => JSON.parse(localStorage.getItem('lkjstr:layout:main')).id === 'wide-a',
    );
    assert.equal(
      await b.evaluate(() => JSON.parse(localStorage.getItem('lkjstr:layout:main')).active),
      'global',
    );
    assert.equal(await b.locator('.tab[data-view="home"]').count(), 0);
    await wake(phone);
    await wait(() => reqs.length === 6 && closes.length === 6, 'phone resume did not read once');
    assert.equal(
      await phone.evaluate(() => JSON.parse(localStorage.getItem('lkjstr:layout:main')).id),
      'phone',
    );
    assert.equal(writes.length, 1, 'remote apply echoed a write');
    // a still shows the tree from before b's new tab. Its next edit joins that tab instead of undoing it.
    await b.locator('button[aria-label="New tab"]:visible').first().click();
    await b.locator('.tab[data-view^="new"]').waitFor();
    await b.clock.fastForward(60_100);
    await wait(() => writes.length === 2, 'the second device did not publish');
    assert.equal(await a.locator('.tab[data-view^="new"]').count(), 0);
    await a.locator('.tab[data-view="bookmarks"]').click({ button: 'middle' });
    await a.clock.fastForward(60_100);
    await a.locator('.tab[data-view^="new"]').waitFor({ timeout: 10_000 });
    assert.equal(await a.locator('.tab[data-view="bookmarks"]').count(), 0);
    const [reads, sends] = [reqs.length, writes.length];
    const off = await device(1440, 'off', false);
    await off.locator('.tab[data-view="bookmarks"]').click();
    await wake(off);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(reqs.length, reads, 'opt-out sent a read');
    assert.equal(closes.length, reads);
    assert.equal(writes.length, sends, 'opt-out sent a write');
    assert.equal(syncSubs.size, 0, 'standing subscription remained');
    console.log(
      'ok sync: 3 start REQ + 2 wake REQ + 1 before each write, all closed, local selections silent, structure -> encrypted EVENT, wide converged, an older tree joined, phone unchanged, off 0',
    );
  }
} finally {
  key.fill(0);
  for (const ctx of contexts) await ctx.close().catch(() => {});
  await browser?.close();
  app.kill();
  fixture?.close();
  for (const socket of clients) socket.terminate();
  ws.close();
  await new Promise((resolve) => server.close(resolve));
}
