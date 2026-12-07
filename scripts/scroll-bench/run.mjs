// node scripts/scroll-bench/run.mjs RELEASE_DIST NEW_OUTPUT_DIR STAMP [chromium|firefox] [1|3|phone]
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { availableParallelism, loadavg, platform, release } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, firefox } from 'playwright-core';
import { commitRailHistory } from '../../web/scripts/smoke-rail-history.mjs';
import { startFixture, imageOrigin } from './fixture.mjs';
import { availablePort, openGeckoTouch } from './firefox-touch.mjs';
import { gesture } from './input.mjs';
import { installObserver, markShiftWrites, snapshot } from './observe.mjs';

const [distArg, outputArg, seconds, onlyBrowser, onlyScene] = process.argv.slice(2);
const stamp = Number(seconds);
const deep = Number(process.env.SCROLL_WARM_ROWS ?? 0);
const railStart = Number(process.env.SCROLL_RAIL_START_ROW ?? -1);
assert(distArg && outputArg && Number.isSafeInteger(stamp) && stamp > 0, 'Pass dist, a new output directory and fixture timestamp');
assert(Number.isInteger(deep) && deep >= 0 && deep <= 800, 'SCROLL_WARM_ROWS must fit the 800-row feed window');
assert(Number.isInteger(railStart) && railStart >= -1);
assert(!onlyBrowser || ['chromium', 'firefox'].includes(onlyBrowser));
assert(!onlyScene || ['1', '3', 'phone'].includes(onlyScene));
const dist = resolve(distArg), output = resolve(outputArg);
await mkdir(output);
const fixture = await startFixture(dist, stamp);
const errors = [];
let geckoPort;
const assets = (await readdir(dist)).filter(f => f === 'index.html' || /^app-.*\.js$|^engine-.*\.wasm$/.test(f));
const hashes = Object.fromEntries(await Promise.all(assets.map(async f =>
  [f, createHash('sha256').update(await readFile(join(dist, f))).digest('hex')])));
await writeFile(join(output, 'fixture.json'), JSON.stringify({ stamp, digest: fixture.digest, hashes,
  events: fixture.records.length, host: { platform: platform(), release: release(), cpus: availableParallelism(),
    node: process.version, time: new Date().toISOString(), load: loadavg() } }));

async function record(page, browser, label, view, kind, name, touch) {
  const takeSnapshot = () => touch ? touch.view(snapshot) : view.evaluate(snapshot);
  const evaluate = touch ? touch.page : page.evaluate.bind(page);
  const before = await takeSnapshot();
  const cdp = name === 'chromium' && !process.env.SCROLL_NO_TRACE ? await browser.newBrowserCDPSession() : undefined;
  const events = [];
  if (cdp) {
    cdp.on('Tracing.dataCollected', e => { for (const item of e.value) events.push(item); });
    const cats = ['blink.user_timing', 'devtools.timeline', 'toplevel', 'v8', 'disabled-by-default-devtools.timeline.frame'];
    if (process.env.SCROLL_PROFILE) cats.push('disabled-by-default-v8.cpu_profiler', 'disabled-by-default-devtools.timeline.stack');
    if (process.env.SCROLL_INVALIDATION) cats.push('disabled-by-default-devtools.timeline.invalidationTracking', 'disabled-by-default-devtools.timeline.stack', 'disabled-by-default-devtools.timeline', 'cc', 'gpu', 'disabled-by-default-cc.debug');
    await cdp.send('Tracing.start', { categories: cats.join(',') });
  }
  const phase = label + '-' + kind;
  let action, samples, after, inputError;
  try {
    await evaluate(p => window.scrollProbe.start(p), phase);
    if (kind !== 'idle') {
      try { action = await gesture(page, view, kind, touch); }
      catch (error) { inputError = error; }
    }
    await delay(kind === 'idle' ? 1500 : 350);
    samples = await evaluate(() => window.scrollProbe.finish());
    after = await takeSnapshot();
  } finally {
    if (cdp) {
      const done = once(cdp, 'Tracing.tracingComplete');
      await cdp.send('Tracing.end');
      await done;
      await cdp.detach();
      await writeFile(join(output, phase + '.trace.json.gz'), gzipSync(JSON.stringify({ traceEvents: events })));
    }
  }
  const receipt = { phase, browser: browser.version(), time: new Date().toISOString(), load: loadavg(),
    before, after, action, inputError: inputError?.message, ...samples };
  await writeFile(join(output, phase + '.json'), JSON.stringify(receipt));
  console.log(phase, before.rows, after.rows, before.top, after.top, samples.scrolls);
  if (inputError) throw inputError;
  const moved = samples.scrollKinds[before.kind] > 0 || before.top !== after.top ||
    (before.centreKey && after.centreKey && before.centreKey !== after.centreKey);
  assert(kind === 'idle' || moved, 'No observed movement in ' + phase);
}

async function run(name, browser, scene) {
  const phone = scene === 'phone', multiple = scene === '3';
  const viewport = { width: phone ? 390 : 1440, height: phone ? 844 : 900 };
  const context = await browser.newContext({ viewport, locale: 'en-US', hasTouch: phone,
    isMobile: phone && name === 'chromium', serviceWorkers: 'block' });
  const label = name + '-' + scene;
  const pageErrors = [];
  try {
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === imageOrigin) return route.fulfill({ path: join(dist, url.pathname.startsWith('/image') ? 'icon-512.png' : 'icon-192.png'),
        contentType: 'image/png', headers: { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' } });
      return [fixture.base, fixture.relay.url.replace('ws:', 'http:')].includes(url.origin) ? route.continue() : route.abort();
    });
    await context.routeWebSocket('**/*', ws => ws.url() === fixture.relay.relays[0].url ? ws.connectToServer() : ws.close());
    await context.addInitScript(installObserver, { countGeometry: process.env.SCROLL_GEOMETRY === '1' });
    if (process.env.SCROLL_INVALIDATION) await context.addInitScript(markShiftWrites);
    await context.addInitScript(({ base, relays, root, account, multiple }) => {
      if (location.origin !== base) return;
      window.nostr = { getPublicKey: async () => account,
        signEvent: async () => { throw Error('Read-only scroll fixture'); } };
      if (localStorage.getItem('lkjstr:migration')) return;
      const put = (k, v) => localStorage.setItem('lkjstr:' + k, JSON.stringify(v));
      const pane = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
      const reader = pane('reader', ['global', 'thread']);
      put('migration', 'owner-audit-1');
      put('layout:guest', pane('guest', ['global']));
      put('layout:main', multiple ? { type: 'split', id: 'r', dir: 'row', sizes: [.4, .3, .3],
        children: [reader, pane('other', ['home']), pane('third', ['notifications'])] } : reader);
      put('settings', { language: 'en', visitorFilter: false, relaySync: false });
      put('relays:' + account, relays);
      put('view:main1:thread', { id: root });
      put('relays:', relays);
    }, { base: fixture.base, relays: fixture.relay.relays, root: fixture.root, account: fixture.account, multiple });
    const page = await context.newPage();
    if (deep) {
      // The setup page must release its Worker on reload. The measured page then
      // opens the default shared engine against the committed archive from cold.
      await page.addInitScript(() => {
        if (location.protocol === 'http:' && !sessionStorage.getItem('scroll-bench-seeded'))
          Object.defineProperty(window, 'SharedWorker', { value: undefined });
      });
    }
    page.on('pageerror', e => pageErrors.push(e.message));
    const view = page.locator('.view[data-kind="global"]:visible').first();
    await page.goto(fixture.base);
    await page.locator('.acct.out').click();
    await page.locator('.view[data-kind="account"]:visible [data-f="extension"]').click();
    await page.locator('.acct:not(.out)').waitFor();
    const stored = await commitRailHistory(page, fixture.records, { sample: [fixture.root, fixture.records.at(-1).id] });
    await writeFile(join(output, label + '-store.json'), JSON.stringify(stored));
    assert(stored.retained && stored.committed >= fixture.records.length);
    if (deep) await page.evaluate(() => sessionStorage.setItem('scroll-bench-seeded', '1'));
    await page.reload();
    if (deep) await page.locator('.tab[data-view="global"]').first().click();
    await view.locator('.list > .note').nth(15).waitFor();
    await view.locator('.time-grip').waitFor();
    await delay(1300);
    if (deep) {
      const rows = view.locator('.list > .note');
      const until = Date.now() + 45000;
      let last;
      for (;;) {
        const count = await rows.count();
        if (count >= deep) break;
        if (last !== count) console.log(label, 'preparing', count, 'of', deep);
        last = count;
        if (Date.now() >= until) {
          await writeFile(join(output, label + '-prep.json'), JSON.stringify({
            snapshot: await view.evaluate(snapshot),
            requests: fixture.relay.observer.trace.filter(i => i.t === 'REQ').slice(-24),
          }));
          throw Error('Could not prepare ' + deep + ' mounted rows, observed ' + count);
        }
        await view.evaluate(e => { e.scrollTop = e.scrollHeight - e.clientHeight * 4; });
        await delay(150);
        await view.evaluate(e => { e.scrollTop = e.scrollHeight - e.clientHeight; });
        await delay(500);
      }
      await delay(1000);
      assert(await rows.count() >= deep, 'Prepared rows fell below ' + deep + ' before measurement');
    }
    const fixed = process.env.SCROLL_PHASES?.split(',');
    for (const kind of phone ? ['idle', 'touch'] : ['idle', 'warm-wheel', 'paging-wheel', 'time-rail', 'scrollbar']) {
      if (fixed && !fixed.includes(kind)) continue;
      try {
        let current = view;
        if (kind === 'scrollbar') {
          await page.locator('.tab[data-view="thread"]').first().click();
          current = page.locator('.view[data-kind="thread"]:visible').first();
          await current.locator('.note').nth(6).waitFor();
        }
        if (kind === 'warm-wheel') {
          await view.evaluate(e => { e.scrollTop = Math.floor((e.scrollHeight - e.clientHeight) * .2); });
          await delay(450);
        }
        if (deep && kind === 'paging-wheel') {
          await view.evaluate(e => { e.scrollTop = e.scrollHeight - e.clientHeight * 6; });
          await delay(500);
        }
        if (kind === 'time-rail' && railStart >= 0) {
          await view.locator('.list > .note').nth(railStart).evaluate(row => {
            const port = row.closest('.view');
            port.scrollTop += row.getBoundingClientRect().top - port.getBoundingClientRect().top;
          });
          await delay(500);
        }
        const touch = kind === 'touch' && name === 'firefox' ? await openGeckoTouch(geckoPort, page.url()) : undefined;
        try { await record(page, browser, label, current, kind, name, touch); }
        finally { await touch?.close(); }
      } catch (error) {
        errors.push({ name, scene, kind, error: error.message });
        console.error(name, scene, kind, error.message);
      }
      await delay(500);
    }
    assert.deepEqual(pageErrors, []);
  } finally { await context.close(); }
}

try {
  for (const [name, type] of Object.entries({ chromium, firefox })) {
    if (onlyBrowser && name !== onlyBrowser) continue;
    const gecko = name === 'firefox' && process.env.SCROLL_PROFILE;
    geckoPort = name === 'firefox' && (!onlyScene || onlyScene === 'phone') ? await availablePort() : undefined;
    const browser = await type.launch({ headless: !process.env.DISPLAY,
      args: name === 'chromium' ? ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] : geckoPort ? ['--remote-debugging-port=' + geckoPort] : [],
      firefoxUserPrefs: { 'widget.gtk.overlay-scrollbars.enabled': false, 'ui.useOverlayScrollbars': 0, 'remote.events.async.touch.enabled': true },
      ...(gecko ? { env: { ...process.env, MOZ_PROFILER_STARTUP: '1', MOZ_PROFILER_STARTUP_FEATURES: 'js,stackwalk,cpu',
        MOZ_PROFILER_STARTUP_FILTERS: 'GeckoMain,Compositor,Renderer,Image', MOZ_PROFILER_SHUTDOWN: join(output, 'firefox-profile.json') } } : {}),
    });
    try {
      for (const scene of onlyScene ? [onlyScene] : ['1', '3', 'phone']) {
        try { await run(name, browser, scene); }
        catch (e) { errors.push({ name, scene, error: e.message }); console.error(name, scene, e.message); }
      }
    } finally { await browser.close(); }
  }
} finally { await fixture.close(); }
assert.deepEqual(errors, []);
