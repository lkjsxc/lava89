// Playwright normally forces every tab focused. Attach to a fresh browser
// without that override so background tabs really become hidden and freeze.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, webkit } from 'playwright-core';

export async function withLifecycleBrowser(mode, test) {
  if (mode.startsWith('webkit')) {
    const browser = await webkit.launch();
    try {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'en-US',
        serviceWorkers: 'block',
      });
      await test(context, mode);
    } finally {
      await browser.close();
    }
    return;
  }
  const profile = await mkdtemp(join(tmpdir(), 'lava89-life-'));
  const child = spawn(
    process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    [
      '--no-sandbox',
      '--no-first-run',
      '--disable-dev-shm-usage',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--remote-debugging-port=0',
      '--window-size=1440,900',
      '--lang=en-US',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--user-data-dir=' + profile,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const stopped = once(child, 'exit');
  let browser;
  try {
    const deadline = Date.now() + 12000;
    let port;
    while (!port && Date.now() < deadline && child.exitCode === null) {
      port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split(
        '\n',
      )[0];
      if (!port) await delay(50);
    }
    if (!port) throw Error('Chromium debugging port unavailable');
    const endpoint = 'http://127.0.0.1:' + port;
    const connect = () => chromium.connectOverCDP(endpoint, { noDefaults: true });
    browser = await connect();
    const withoutDebugger = async (run) => {
      // CDP attachment itself protects an inspected tab from Chromium discard.
      await browser.close();
      await run(endpoint);
      browser = await connect();
      return browser.contexts()[0];
    };
    await test(browser.contexts()[0], mode, withoutDebugger);
  } finally {
    await browser?.close();
    child.kill();
    await stopped;
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

// Use the pinned browser's own Discards page, including its real lifecycle state.
export async function discardFixture(context, origin, withoutDebugger) {
  const control = await context.newPage();
  await control.goto('chrome://chrome-urls/');
  await control.evaluate(async () => {
    const { browserProxyFactory } = await import('/chrome_urls.mojom-webui.js');
    await browserProxyFactory.getInstance().handler.setDebugPagesEnabled(true);
  });
  await control.goto('chrome://discards/');
  await control.bringToFront();
  await control.evaluate(async (origin) => {
    const { getOrCreateDetailsProvider } = await import('/discards.js');
    const { LifecycleUnitDiscardReason, LifecycleUnitState } = await import(
      '/lifecycle_unit_state.mojom-webui.js'
    );
    const provider = getOrCreateDetailsProvider();
    const find = async () =>
      (await provider.getTabDiscardsInfo()).infos.find((tab) =>
        tab.tabUrl.startsWith(origin + '/'),
      );
    const initial = await find();
    if (!initial) throw Error('fixture tab missing from discard inventory');
    setTimeout(async () => {
      try {
        await provider.discardById(initial.id, LifecycleUnitDiscardReason.EXTERNAL);
        let latest;
        for (let attempt = 0; attempt < 60; attempt++) {
          latest = await find();
          if (
            latest?.state === LifecycleUnitState.DISCARDED &&
            latest.discardCount > initial.discardCount
          ) {
            window.fixtureDiscarded = latest.id;
            document.title = 'fixture discarded';
            return;
          }
          await new Promise((done) => setTimeout(done, 100));
        }
        throw Error(
          JSON.stringify({
            id: latest?.id,
            state: latest?.state,
            count: latest?.discardCount,
            reasons: latest?.cannotDiscardReasons,
          }),
        );
      } catch (error) {
        document.title = 'discard failed ' + error;
      }
    }, 600);
  }, origin);
  return withoutDebugger(async (endpoint) => {
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const tabs = await (await fetch(endpoint + '/json/list')).json();
      const state = tabs.find((tab) => tab.url === 'chrome://discards/')?.title ?? '';
      if (state === 'fixture discarded') return;
      if (state.startsWith('discard failed')) throw Error(state);
      await delay(100);
    }
    throw Error('missing discard receipt from Chromium');
  });
}

export async function reloadDiscarded(context) {
  const control = context.pages().find((p) => p.url() === 'chrome://discards/');
  await control.evaluate(async () => {
    const { getOrCreateDetailsProvider } = await import('/discards.js');
    await getOrCreateDetailsProvider().loadById(window.fixtureDiscarded);
  });
}

export async function setupLifecyclePage(context, mode, relay, pubkey) {
  await context.addInitScript(
    ({ relay, pubkey, fallback }) => {
      if (fallback) Object.defineProperty(window, 'SharedWorker', { value: undefined });
      if (location.protocol !== 'http:') return;
      const put = (key, value) => {
        if (!localStorage.getItem('lkjstr:' + key))
          localStorage.setItem('lkjstr:' + key, JSON.stringify(value));
      };
      const tile = (id, tab) => ({ type: 'pane', id, tabs: [tab], active: tab });
      put('migration', 'owner-audit-1');
      put('layout:guest', tile('g', 'global'));
      put('layout:main', {
        type: 'split',
        id: 'r',
        dir: 'row',
        sizes: [0.6, 0.4],
        children: [tile('a', 'global'), tile('b', 'compose')],
      });
      for (const owner of ['', pubkey])
        put('relays:' + owner, [{ url: relay, read: true, write: true, search: false }]);
      window.nostr = { getPublicKey: async () => pubkey, signEvent: window.fixtureSign };
      window.lifecycleEvents = [];
      for (const event of ['freeze', 'resume', 'visibilitychange', 'online', 'offline', 'pageshow'])
        (['visibilitychange', 'freeze', 'resume'].includes(event)
          ? document
          : window
        ).addEventListener(
          event,
          () => window.lifecycleEvents.push(event + '/' + document.visibilityState),
          true,
        );
    },
    { relay, pubkey, fallback: mode.includes('fallback') },
  );
  if (mode === 'clock')
    await context.addInitScript(() => {
      const now = Date.now;
      Date.now = () => now() + (window.sleepOffset ?? 0);
    });
}
