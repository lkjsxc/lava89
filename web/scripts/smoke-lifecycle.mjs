import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { withLifecycleBrowser } from './lifecycle-browser.mjs';
import { postFixture } from './smoke-post-latency-fixture.mjs';

// Background visibility and freeze require a real second tab in a headed browser.
if (process.env.LAVA89_LIFECYCLE_XVFB !== '1') {
  const result = spawnSync(
    'xvfb-run',
    ['-a', 'env', 'LAVA89_LIFECYCLE_XVFB=1', process.execPath, ...process.argv.slice(1)],
    { stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const fixture = await postFixture(process.env.LKJSTR_SMOKE_DIST ?? 'dist');
const cases = process.argv.slice(2);
let sequence = 0;
async function scenario(context, mode) {
  const name = `${mode}-${++sequence}`;
  const sockets = new Map(),
    trace = [];
  const body = 'Resume post ' + name;
  const fresh = 'Resume row ' + name;
  let wake = 0,
    silent;
  const routes = fixture.caseRoutes(name, [], [], body, {
    allowFrame: (id) => id !== silent,
    socketOpened(_route, socket, id) {
      sockets.set(id, socket);
      socket.on('close', () => sockets.delete(id));
    },
    wire(_route, [kind, arg, ...filters], id) {
      if (kind === 'EVENT' && arg.content !== body) return;
      if (trace.length < 4000)
        trace.push({ id, kind, wire: kind === 'EVENT' ? arg.id : arg, filters, at: Date.now() });
    },
    response(_route, [kind, wire, value], id) {
      if (kind === 'EVENT' && value.content !== fresh) return;
      if (trace.length < 4000) trace.push({ id, kind: 'rx-' + kind, wire, at: Date.now() });
    },
  });
  try {
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      const local =
        url.origin === fixture.base || (mode === 'discard' && url.protocol === 'chrome:');
      return local ? route.continue() : route.abort();
    });
    await context.exposeFunction('fixtureSign', fixture.sign);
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
        for (const event of [
          'freeze',
          'resume',
          'visibilitychange',
          'online',
          'offline',
          'pageshow',
        ])
          (['visibilitychange', 'freeze', 'resume'].includes(event)
            ? document
            : window
          ).addEventListener(
            event,
            () => window.lifecycleEvents.push(event + '/' + document.visibilityState),
            true,
          );
      },
      { relay: routes.readerUrl, pubkey: fixture.pubkey, fallback: mode.includes('fallback') },
    );
    if (mode === 'clock')
      await context.addInitScript(() => {
        const now = Date.now;
        Date.now = () => now() + (window.sleepOffset ?? 0);
      });
    context.setDefaultTimeout(12000);
    let page = await context.newPage();
    await page.goto(fixture.base);
    await page.locator('.view[data-kind="global"]:visible .note').first().waitFor();
    await page.locator('.acct.out').click();
    await page.locator('[data-f="extension"]:visible').click();
    await page.locator('.view[data-kind="compose"]:visible textarea').waitFor();
    let peer;
    if (mode.includes('multi') || mode === 'fallback-follower') {
      peer = await context.newPage();
      await peer.goto(fixture.base);
      await peer.locator('.view[data-kind="global"]:visible .note').first().waitFor();
      if (mode === 'fallback-follower') [page, peer] = [peer, page];
    }
    const global = page.locator('.view[data-kind="global"]:visible');
    const compose = page.locator('.view[data-kind="compose"]:visible');
    const draft = compose.locator('textarea');
    await draft.fill(body);
    await global.locator('.note').first().waitFor();
    await delay(350);
    assert.equal(sockets.size, 1, name + ' settled sockets');
    const original = [...sockets.keys()][0];
    const socket = sockets.get(original);
    const layout = await page.evaluate(() => localStorage.getItem('lkjstr:layout:main'));
    const note = await fixture.sign({
      pubkey: fixture.pubkey,
      kind: 1,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: fresh,
    });
    const isWebkit = mode.startsWith('webkit');
    const synthetic = mode === 'webkit';
    const discard = mode === 'discard';
    const freeze = !discard && !isWebkit && !mode.includes('offline') && !mode.includes('clock');
    const cdp = isWebkit ? null : await context.newCDPSession(page);
    let discards, cover;
    if (freeze || discard) {
      await page.bringToFront();
      cover = await context.newPage();
      await cover.bringToFront();
      console.log(
        JSON.stringify({
          mode,
          hidden: await page.evaluate(() => document.hidden),
          window: (await cdp.send('Browser.getWindowForTarget')).windowId,
          cover: (await (await context.newCDPSession(cover)).send('Browser.getWindowForTarget'))
            .windowId,
        }),
      );
      await page.waitForFunction(() => document.hidden, undefined, { polling: 100 });
    }
    if (discard) {
      discards = await context.newPage();
      await discards.goto('chrome://discards');
      await discards.bringToFront();
      const row = discards.locator('tr').filter({ hasText: fixture.base });
      await row.getByText('[Urgent Discard]', { exact: true }).click();
      await row.getByText('Discarded', { exact: false }).first().waitFor();
    }
    const leader = mode === 'fallback-follower' ? await context.newCDPSession(peer) : undefined;
    if (leader) await leader.send('Page.setWebLifecycleState', { state: 'frozen' });
    if (freeze) await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
    if (mode.includes('offline')) await context.setOffline(true);
    if (synthetic)
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
    if (mode.includes('hard')) socket.terminate();
    else if (!mode.includes('healthy')) {
      // Keep TCP open and blackhole this generation in both directions.
      silent = original;
    }
    routes.reader.add(note);
    if (mode.includes('long')) await delay(125000);
    else await delay(150);
    wake = Date.now();
    if (freeze) {
      await cdp.send('Page.setWebLifecycleState', { state: 'active' });
      await page.bringToFront();
    }
    if (discard) {
      await discards
        .locator('tr')
        .filter({ hasText: fixture.base })
        .getByText('[Load]', { exact: true })
        .click();
      await page.bringToFront();
      await page.waitForFunction(() => document.wasDiscarded === true);
    }
    if (mode.includes('offline')) await context.setOffline(false);
    if (synthetic)
      await page.evaluate(() => {
        delete document.visibilityState;
        document.dispatchEvent(new Event('visibilitychange'));
      });
    if (mode.includes('clock')) {
      await page.evaluate(() => {
        window.sleepOffset = 300000;
      });
    }
    try {
      await global
        .getByText(fresh, { exact: true })
        .first()
        .waitFor({ timeout: mode === 'clock' ? 30000 : 10000 });
    } finally {
      console.log(
        JSON.stringify({
          name,
          original,
          wake,
          events: await page.evaluate(() => window.lifecycleEvents),
          wires: trace.filter(
            (f) =>
              f.at >= wake &&
              (f.kind === 'REQ' ||
                f.kind === 'rx-EOSE' ||
                f.kind === 'DISCONNECT' ||
                f.kind === 'rx-EVENT'),
          ),
        }),
      );
    }
    if (mode === 'clock')
      await page.evaluate(() => {
        window.sleepOffset = 0;
      });
    const delivery = trace.find((f) => f.kind === 'rx-EVENT');
    assert.ok(delivery, 'fresh signed event crossed a live wire');
    const request = trace.find(
      (f) => f.id === delivery.id && f.kind === 'REQ' && f.wire === delivery.wire,
    );
    const filter = request?.filters.find(
      (f) =>
        f.kinds?.includes(1) &&
        !f.ids &&
        (!f.authors || f.authors.includes(note.pubkey)) &&
        !Object.keys(f).some((key) => key.startsWith('#')),
    );
    assert.ok(filter && filter.limit > 0 && filter.limit <= 200, 'bounded note read');
    if (filter.since !== undefined)
      assert.equal(
        filter.since,
        routes.reader.stored[0].created_at - 2,
        'verified feed watermark overlap',
      );
    assert.ok(
      trace.some((f) => f.kind === 'rx-EOSE' && f.id === delivery.id && f.wire === delivery.wire),
    );
    if (silent !== undefined)
      assert.notEqual(delivery.id, original, 'new connection delivered the missed event');
    if (mode === 'healthy') assert.equal(delivery.id, original);
    assert.equal(await global.getByText(fresh, { exact: true }).count(), 1);
    assert.equal(await draft.inputValue(), body);
    assert.equal(await page.evaluate(() => localStorage.getItem('lkjstr:layout:main')), layout);
    await compose.getByRole('button', { name: 'Post', exact: true }).click();
    await compose.locator('.csend[data-phase="sent"]').waitFor();
    await delay(400);
    if (leader) await leader.send('Page.setWebLifecycleState', { state: 'active' });
    if (peer) await peer.getByText(fresh, { exact: true }).first().waitFor();
    const posts = trace.filter((f) => f.kind === 'EVENT');
    assert.equal(posts.length, 1);
    assert.ok(trace.some((f) => f.kind === 'rx-OK' && f.wire === posts[0].wire));
    assert.equal(sockets.size, 1);
    console.log(
      JSON.stringify({
        name,
        post: posts[0].wire,
        accepted: 1,
        activeSockets: sockets.size,
        draftSurvived: true,
      }),
    );
    console.log('ok lifecycle ' + name);
  } finally {
    await Promise.all(context.pages().map((page) => page.close().catch(() => {})));
  }
}
try {
  for (const mode of cases.length
    ? cases
    : [
        'freeze',
        'hard',
        'offline',
        'multi',
        'fallback',
        'fallback-multi',
        'clock',
        'healthy',
        'webkit',
      ]) {
    await withLifecycleBrowser(mode, scenario);
  }
} finally {
  await fixture.close();
}
