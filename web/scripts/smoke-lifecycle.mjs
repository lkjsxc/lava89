import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import {
  discardFixture,
  reloadDiscarded,
  setupLifecyclePage,
  withLifecycleBrowser,
} from './lifecycle-browser.mjs';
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
async function scenario(context, mode, withoutDebugger) {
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
      if (trace.length < 4000)
        trace.push({
          id,
          kind: 'rx-' + kind,
          wire,
          accepted: kind === 'OK' && value,
          at: Date.now(),
        });
    },
  });
  try {
    const prepare = async () => {
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        const local =
          url.origin === fixture.base || (mode === 'discard' && url.protocol === 'chrome:');
        return local ? route.continue() : route.abort();
      });
      await context.exposeFunction('fixtureSign', fixture.sign);
      await setupLifecyclePage(context, mode, routes.readerUrl, fixture.pubkey);
      context.setDefaultTimeout(12000);
    };
    await prepare();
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
    let global = page.locator('.view[data-kind="global"]:visible');
    let compose = page.locator('.view[data-kind="compose"]:visible');
    let draft = compose.locator('textarea');
    await draft.fill(body);
    await global.locator('.note').first().waitFor();
    await delay(350);
    assert.equal(sockets.size, 1, name + ' settled sockets');
    const original = [...sockets.keys()][0];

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
    const freeze = !discard && !isWebkit && !['healthy', 'offline', 'clock'].includes(mode);
    const cdp = isWebkit ? null : await context.newCDPSession(page);
    let cover;
    const documentStart = discard ? await page.evaluate(() => performance.timeOrigin) : 0;
    if (freeze || discard) {
      await page.bringToFront();
      cover = (mode !== 'fallback-follower' && peer) || (await context.newPage());
      await cover.bringToFront();
      await page.waitForFunction(() => document.hidden, undefined, { polling: 100 });
    }
    if (discard) {
      context = await discardFixture(context, fixture.base, withoutDebugger);
      await prepare();
    }
    const leader = mode === 'fallback-follower' ? await context.newCDPSession(peer) : undefined;
    if (leader) await leader.send('Page.setWebLifecycleState', { state: 'frozen' });
    if (freeze) await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
    if (mode.includes('offline') || mode === 'healthy') await context.setOffline(true);
    if (synthetic)
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
    const affected = [...sockets.keys()].at(-1) ?? original;
    if (mode.includes('hard')) sockets.get(affected)?.terminate();
    else if (!mode.includes('healthy')) {
      // Keep TCP open and blackhole this generation in both directions.
      silent = affected;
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
      await reloadDiscarded(context);
      const end = Date.now() + 10000;
      do {
        page = context.pages().find((p) => p.url().startsWith(fixture.base + '/'));
        if (!page) await delay(100);
      } while (!page && Date.now() < end);
      assert.ok(page, 'Chromium restored the fixture tab');
      global = page.locator('.view[data-kind="global"]:visible');
      compose = page.locator('.view[data-kind="compose"]:visible');
      draft = compose.locator('textarea');
      await page.bringToFront();
      await page.waitForFunction((before) => performance.timeOrigin !== before, documentStart);
      console.log(
        JSON.stringify({
          discarded: true,
          newDocument: true,
          wasDiscarded: await page.evaluate(() => document.wasDiscarded),
        }),
      );
    }
    if (mode.includes('offline') || mode === 'healthy') await context.setOffline(false);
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
    if (freeze) {
      const events = await page.evaluate(() => window.lifecycleEvents);
      assert.ok(events.includes('freeze/hidden'), 'Chromium froze the background document');
      assert.ok(
        events.some((event) => event.startsWith('resume/')),
        'Chromium resumed it',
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
      assert.notEqual(delivery.id, silent, 'new connection delivered the missed event');
    if (mode === 'healthy') {
      await delay(3500); // Past the ordinary wake deadline, the original connection is still usable.
      assert.ok(sockets.has(original));
      assert.equal(delivery.id, original);
      const proof = trace.find((frame) => frame.kind === 'REQ' && frame.wire.startsWith('wake'));
      assert.ok(
        proof &&
          trace.some((f) => f.kind === 'rx-EOSE' && f.id === proof.id && f.wire === proof.wire),
      );
    }
    assert.equal(await global.getByText(fresh, { exact: true }).count(), 1);
    assert.equal(await draft.inputValue(), body);
    assert.equal(await page.evaluate(() => localStorage.getItem('lkjstr:layout:main')), layout);
    await compose.getByRole('button', { name: 'Post', exact: true }).click();
    await compose.locator('.csend[data-phase="sent"]').waitFor();
    await delay(400);
    if (leader) await leader.send('Page.setWebLifecycleState', { state: 'active' });
    if (peer) {
      await peer.bringToFront();
      await peer.getByText(fresh, { exact: true }).first().waitFor();
    }
    const posts = trace.filter((f) => f.kind === 'EVENT');
    assert.equal(posts.length, 1);
    assert.ok(
      trace.some((f) => f.kind === 'rx-OK' && f.wire === posts[0].wire && f.accepted === true),
    );
    const feeds = routes.reader
      .activeFilters()
      .filter(
        (f) =>
          f.kinds?.includes(1) &&
          !f.ids &&
          !f.authors &&
          !f.until &&
          !Object.keys(f).some((k) => k.startsWith('#')),
      );
    assert.ok(feeds.length <= 1, 'at most one settled live global subscription');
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
    : ['freeze', 'hard', 'offline', 'multi', 'fallback', 'fallback-multi']) {
    await withLifecycleBrowser(mode, scenario);
  }
} finally {
  await fixture.close();
}
