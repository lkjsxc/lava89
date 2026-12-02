import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { postFixture } from './smoke-post-latency-fixture.mjs';
import { attachSessionWorker, observeSessionRuntime } from './smoke-session-observer.mjs';

const cycleCount = Number(process.env.LAVA89_SESSION_CYCLES ?? 16);
assert(Number.isInteger(cycleCount) && cycleCount >= 4 && cycleCount <= 120);
const postEvery = Number(process.env.LAVA89_SESSION_POST_EVERY ?? 4);
assert(Number.isInteger(postEvery) && postEvery >= 0);
const fixture = await postFixture(process.env.LKJSTR_SMOKE_DIST ?? 'dist');
const profile = await mkdtemp(join(tmpdir(), 'lava89-session-'));
const errors = [];
const samples = [];
const prefix = 'Session loopback post ';
const active = new Map();
const wire = { req: 0, close: 0, peak: 0 };
const routes = fixture.caseRoutes('session', ['fast'], [], (body) => body.startsWith(prefix), {
  wire(_route, [type, id], connection) {
    const open = active.get(connection) ?? new Set();
    if (type === 'REQ') {
      wire.req++;
      open.add(id);
      active.set(connection, open);
      wire.peak = Math.max(wire.peak, openRequests());
    }
    if (type === 'CLOSE') {
      wire.close++;
      open.delete(id);
    }
    if (type === 'DISCONNECT') active.delete(connection);
  },
});

const openRequests = () => [...active.values()].reduce((n, open) => n + open.size, 0);

let context, worker;
try {
  const pubkey = fixture.pubkey;
  const peer = await fixture.sign({ fixtureActor: true });
  const now = Math.floor(Date.now() / 1000);
  const make = (kind, content = '', tags = [], age = 2, author = pubkey) =>
    fixture.sign({ pubkey: author, kind, content, tags, created_at: now - age });
  routes.reader.add(await make(0, '{"name":"Session Fixture"}'));
  routes.reader.add(await make(0, '{"name":"Session Peer"}', [], 3, peer.pubkey));
  routes.reader.add(
    await make(3, '', [
      ['p', pubkey],
      ['p', peer.pubkey],
    ]),
  );
  routes.reader.add(await make(10050, '', [['relay', routes.readerUrl]]));
  for (let i = 0; i < 64; i++)
    routes.reader.add(
      await make(
        1,
        `Session row ${i} — ${'body '.repeat(16)}`,
        i % 8 === 0
          ? [
              ['p', pubkey],
              ['t', 'session'],
            ]
          : [],
        90 - i,
        i % 2 ? pubkey : peer.pubkey,
      ),
    );
  context = await chromium.launchPersistentContext(profile, {
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    viewport: { width: 1440, height: 900 },
    locale: 'en-US',
    serviceWorkers: 'block',
    args: [
      '--no-sandbox',
      '--disable-background-networking',
      '--remote-debugging-port=0',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  worker = await attachSessionWorker(profile);
  await context.route('**/*', (route) =>
    route.request().url().startsWith(`${fixture.base}/`) ? route.continue() : route.abort(),
  );
  await context.exposeFunction('fixtureSign', fixture.sign);
  await context.exposeFunction('fixtureCrypto', async (operation, peer, data) => {
    const result = await fixture.sign({ fixtureCrypto: { operation, peer, data, pubkey } });
    return result.value;
  });
  await context.addInitScript(observeSessionRuntime);
  await context.addInitScript(
    ({ routes, pubkey }) => {
      if (location.protocol !== 'http:' || self !== top) return;
      const put = (key, value) => {
        if (!localStorage.getItem(`lkjstr:${key}`))
          localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
      };
      const tile = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
      put('migration', 'owner-audit-1');
      put('layout:guest', tile('g', ['global']));
      put('layout:main', {
        type: 'split',
        id: 'root',
        dir: 'row',
        sizes: [0.36, 0.34, 0.3],
        children: [
          tile('home', ['home', 'profile']),
          {
            type: 'split',
            id: 'center',
            dir: 'col',
            sizes: [0.5, 0.5],
            children: [
              tile('readers', ['notifications', 'activity', 'messages']),
              tile('post', ['compose']),
            ],
          },
          tile('app', ['napplet', 'napplet~2']),
        ],
      });
      put('view:main1:profile', { pubkey });
      put('view:main1:napplet', { id: 'clock' });
      put('view:main1:napplet~2', { id: 'tag-board' });
      for (const owner of ['', pubkey])
        localStorage.setItem(`lkjstr:relays:${owner}`, JSON.stringify(routes));
      window.nostr = {
        getPublicKey: async () => pubkey,
        async signEvent(event) {
          if (event.kind === 1) window.sessionProbeMark('signerStart');
          const answer = await window.fixtureSign(event);
          if (event.kind === 1) window.sessionProbeMark('signerReply');
          return answer;
        },
        nip44: {
          encrypt: (peer, data) => window.fixtureCrypto('nip44_encrypt', peer, data),
          decrypt: (peer, data) => window.fixtureCrypto('nip44_decrypt', peer, data),
        },
      };
    },
    {
      pubkey,
      routes: [
        { url: routes.readerUrl, read: true, write: false, search: true },
        { url: routes.writeUrls[0], read: false, write: true, search: false },
      ],
    },
  );
  const page = context.pages()[0];
  page.on('pageerror', (error) => errors.push(error.name));
  page.setDefaultTimeout(9000);
  const pageCdp = await context.newCDPSession(page);
  await pageCdp.send('Performance.enable');
  await page.goto(fixture.base);
  await page.locator('.view[data-kind="global"] .note').first().waitFor();
  await page.locator('.acct.out').click();
  await page.locator('[data-f="extension"]:visible').click();
  const tab = (id) => page.locator(`.tab[data-view="${id}"]`);
  const view = (kind) => page.locator(`.view[data-kind="${kind}"]:visible`);
  await view('home').locator('.note').first().waitFor();
  await view('napplet').locator('iframe.napplet-frame').waitFor();
  await tab('napplet~2').click();
  await view('napplet').locator('iframe.napplet-frame').waitFor();
  await tab('napplet').click();
  for (const kind of ['profile', 'messages', 'activity', 'notifications', 'home']) {
    await tab(kind).click();
    await view(kind).waitFor();
  }
  await view('home').locator('.note').first().waitFor();
  let previousCpu;
  const visibility = (hidden) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (value ? 'hidden' : 'visible'),
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  const compose = view('compose');
  let posts = 0;
  async function post(cycle) {
    routes.marks.length = 0;
    await compose.locator('textarea').fill(prefix + cycle);
    await compose.getByRole('button', { name: 'Post', exact: true }).click();
    await page.waitForFunction(() => window.sessionProbe().clocks.paint, undefined, {
      timeout: 7000,
    });
    const host = (await worker.sample(false)).clocks;
    const at = await page.evaluate(() => window.sessionProbe().clocks);
    const event = routes.marks.find((mark) => mark.type === 'write');
    const accept = routes.marks.find((mark) => mark.type === 'ok');
    assert(
      event && accept && host.note && host['publish.signed'] && at.signerReply,
      'all post stages observed',
    );
    posts++;
    return {
      feedback: at.feedback - at.press,
      uiDispatch: at.note - at.press,
      workerQueue: host.note - at.note,
      workerToSign: host.sign - host.note,
      signer: at.signerReply - at.signerStart,
      signedToWire: event.at - host['publish.signed'],
      eventToOk: accept.at - event.at,
      okToPaint: at.paint - accept.at,
      post: at.paint - at.press,
    };
  }
  for (let n = 0; n <= cycleCount; n++) {
    if (n) {
      wire.peak = openRequests();
      await tab('napplet~2').click();
      await tab('messages').click();
      await tab('profile').click();
      await visibility(true);
      await delay(90);
      await visibility(false);
      await tab('activity').click();
      await tab('notifications').click();
      await tab('napplet').click();
      await tab('home').click();
      await view('home').evaluate((el) => el.scrollBy(0, 650));
      await delay(80);
      assert.ok(await view('home').evaluate((el) => el.scrollTop > 0), 'Home actually scrolled');
      await view('home').evaluate((el) => el.scrollTo(0, 0));
    }
    const timing =
      n === 0 || n === cycleCount || (postEvery && n % postEvery === 0) ? await post(n) : undefined;
    await delay(200);
    await pageCdp.send('HeapProfiler.collectGarbage');
    const metrics = Object.fromEntries(
      (await pageCdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [
        name,
        value,
      ]),
    );
    const settled = await worker.sample();
    const pageSettled = await page.evaluate(() => window.sessionProbe());
    const processes = (await worker.send('SystemInfo.getProcessInfo')).processInfo;
    const totalCpu = processes.reduce((total, process) => total + process.cpuTime, 0);
    const currentCpu = { chrome: totalCpu, main: metrics.TaskDuration };
    const row = {
      cycle: n,
      posts,
      timing,
      pageHeap: metrics.JSHeapUsedSize,
      workerHeap: settled.heapBytes,
      nodes: metrics.Nodes,
      listeners: metrics.JSEventListeners,
      documents: metrics.Documents,
      timers: [pageSettled.timers, settled.timers],
      backlog: [pageSettled.sent - settled.received, settled.sent - pageSettled.received],
      workerHeartbeats: settled.wakes,
      cpu: previousCpu && {
        chrome: currentCpu.chrome - previousCpu.chrome,
        main: currentCpu.main - previousCpu.main,
      },
      relay: {
        ...wire,
        open: openRequests(),
        activeFilters: routes.reader.activeFilters().length,
        sockets: routes.reader.connections(),
      },
    };
    previousCpu = currentCpu;
    samples.push(row);
    console.log(JSON.stringify(row));
  }
  assert.ok(
    samples.at(-1).workerHeartbeats > samples[0].workerHeartbeats,
    'visibility wakes the Worker',
  );
} finally {
  await context?.close();
  worker?.close();
  await fixture.close();
  await rm(profile, { recursive: true, force: true });
  if (process.env.LAVA89_SESSION_REPORT)
    await writeFile(process.env.LAVA89_SESSION_REPORT, `${JSON.stringify(samples, null, 2)}\n`);
}
assert.deepEqual(errors, [], 'browser page errors');
if (!process.argv.includes('--measure')) {
  const warm = samples[3];
  for (const row of samples.slice(4)) {
    if (row.timing)
      assert.ok(
        row.timing.feedback < 500 && row.timing.workerQueue < 400 && row.timing.post < 1500,
      );
    const newPosts = row.posts - warm.posts;
    assert.ok(row.nodes - warm.nodes < 600 + newPosts * 230);
    assert.ok(row.listeners - warm.listeners < 150 + newPosts * 65);
    assert.ok(
      row.pageHeap - warm.pageHeap < 12_000_000 && row.workerHeap - warm.workerHeap < 8_000_000,
    );
    assert.ok(row.timers.every((count, i) => count - warm.timers[i] < 12));
    assert.ok(row.backlog.every((depth) => Math.abs(depth) < 12));
    assert.ok(row.relay.activeFilters < 48);
  }
}
console.log(`ok session performance (${cycleCount} cycles)`);
