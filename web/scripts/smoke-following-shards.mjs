// Run the same signed relay holdings through two packaged Workers and the real Home UI.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { following, followingFixture } from '../../scripts/following-shards-browser-relay.mjs';
import { applyOps } from '../src/engine/ops.ts';
import { accounts } from './smoke-visitors.mjs';

const timeout = 30_000;
const output = process.env.LAVA89_FOLLOWING_REPORT ?? 'tmp/following-shards/browser.json';
const browser = await chromium.launch({ headless: true,
  executablePath: process.env.LAVA89_CHROME || process.env.LKJSTR_CHROME,
  args: ['--no-sandbox', '--disable-background-networking'] });
const fixture = await followingFixture();
const report = {};

async function observingContext(base) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 840 },
    locale: 'en-US', serviceWorkers: 'block' });
  const errors = [];
  context.on('page', (page) => page.on('pageerror', (error) => errors.push(String(error))));
  const origins = [base, fixture.origin.replace('ws:', 'http:')];
  await context.route('**/*', (route) => origins.includes(new URL(route.request().url()).origin)
    ? route.continue() : route.abort());
  await context.addInitScript(({ pubkey, urls }) => {
    if (location.protocol !== 'http:' || !window.SharedWorker) return;
    const put = (key, value) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value));
    };
    const layout = (kind) => ({ type: 'pane', id: kind, tabs: [kind], active: kind });
    put('lkjstr:migration', 'owner-audit-1');
    put('lkjstr:layout:guest', layout('global'));
    put('lkjstr:layout:main', layout('home'));
    put('lkjstr:relays:', []);
    put(`lkjstr:relays:${pubkey}`, urls.map((url) => ({ url, read: true, write: false, search: false })));
    window.nostr = {
      getPublicKey: async () => pubkey,
      signEvent: async () => { throw new Error('read-only fixture received a signing request'); },
    };
    window.followingProbe = [];
    const Native = window.SharedWorker;
    window.SharedWorker = class extends Native {
      constructor(url, options) {
        const observing = String(url).includes('engine-shared-');
        const reload = new URLSearchParams(location.search).has('following-reload');
        if (observing && reload) options = { ...options, name: options?.name + '-following-reload' };
        super(url, options);
        if (!observing) return;
        window.followingWorkerName = options?.name;
        const post = this.port.postMessage.bind(this.port);
        const visible = new Set();
        this.port.postMessage = (data, ...tail) => {
          if (data.t === 'hint' && window.followingProbeOpen) {
            const hint = data.hint;
            for (const sub of hint.visibleSubs) visible.add(sub);
            data = { ...data, hint: { ...hint, visibleSubs: [...hint.visibleSubs, 'following-probe'] } };
          }
          return post(data, ...tail);
        };
        this.port.addEventListener('message', ({ data }) => {
          if (data.sub !== 'following-probe' || !['rows', 'patch'].includes(data.t)) return;
          if (window.followingProbe.length >= 300) throw new Error('fixture row-message limit');
          window.followingProbe.push(data);
        });
        window.openFollowingProbe = () => {
          window.followingProbeOpen = true;
          const sub = 'following-probe';
          post({ t: 'open', sub, query: { source: 'home', account: pubkey } });
          post({ t: 'window', sub, anchor: 'top', before: 0, after: 80, liveAbove: true });
          post({ t: 'hint', hint: { visibleSubs: [...visible, sub], focusedSub: sub,
            pageHidden: false, idle: false, saveData: false } });
        };
      }
    };
  }, { pubkey: fixture.pubkey, urls: fixture.urls });
  return { context, errors };
}

async function seed(page, base, events) {
  await page.goto(base + '/LICENSE.txt');
  await page.evaluate(async (events) => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('lkjstr-wasm', 1);
      open.onerror = () => reject(open.error);
      open.onupgradeneeded = () => {
        const store = open.result.createObjectStore('events', { keyPath: 'id' });
        store.createIndex('created_at', 'created_at');
        open.result.createObjectStore('kv');
      };
      open.onsuccess = () => resolve(open.result);
    });
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction('events', 'readwrite');
        const store = tx.objectStore('events');
        for (const event of events)
          store.put({ id: event.id, created_at: event.created_at, raw: JSON.stringify(event) });
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }, events);
}

async function readCheckpoint(page, id) {
  return page.evaluate(async (id) => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('lkjstr-wasm');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => resolve(open.result);
    });
    try {
      return await new Promise((resolve, reject) => {
        const get = db.transaction('events').objectStore('events').get(id);
        get.onsuccess = () => resolve(get.result?.raw ?? null);
        get.onerror = () => reject(get.error);
      });
    } finally { db.close(); }
  }, id);
}

async function coverage(page, expected) {
  const end = Date.now() + timeout;
  let ids = [];
  while (Date.now() < end) {
    const messages = await page.evaluate(() => window.followingProbe);
    let rows = [];
    for (const message of messages) rows = message.t === 'rows' ? message.rows : applyOps(rows, message.ops);
    ids = rows.map((row) => row.id);
    if (ids.length >= expected.length) break;
    await page.waitForTimeout(100);
  }
  const difference = expected.findIndex((id, i) => id !== ids[i]);
  assert(ids.length === expected.length && difference === -1,
    `Following chronology differs (${ids.length}/${expected.length} rows, ` +
    `first difference ${difference < 0 ? expected.length : difference})`);
  return ids.length;
}

async function paint(page, id, start) {
  const row = page.locator(`.view[data-kind="home"]:visible article[data-note="${id}"]`);
  await row.waitFor({ timeout });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  return Date.now() - start;
}

async function probe(page) {
  await page.waitForFunction(() => typeof window.openFollowingProbe === 'function', null, { timeout });
  await page.evaluate(() => window.openFollowingProbe());
}

function metrics(slice) {
  const out = slice.filter((r) => r.dir === 'out');
  const received = slice.filter((r) => r.dir === 'in');
  const events = received.filter((r) => r.type === 'EVENT');
  const requests = out.filter((r) => r.frame[0] === 'REQ');
  const trafficByRelay = {};
  for (const row of slice) {
    const counts = (trafficByRelay[row.route] ??= { requests: 0, bytesOut: 0, bytesIn: 0 });
    if (row.dir === 'in') counts.bytesIn += row.bytes;
    else {
      counts.bytesOut += row.bytes;
      if (row.frame[0] === 'REQ') counts.requests++;
    }
  }
  return {
    requests: requests.length, bytesOut: out.reduce((sum, r) => sum + r.bytes, 0),
    bytesIn: received.reduce((sum, r) => sum + r.bytes, 0),
    duplicateEvents: events.length - new Set(events.map((r) => r.event)).size,
    trafficByRelay,
    followingFrames: requests.filter((r) => r.frame.slice(2).some(following)),
  };
}

async function scenario(arm, dist) {
  const child = spawn(process.execPath, [
    'web/scripts/serve.ts', '--port=0', `--dist=${dist}`,
    `--test-relay=${fixture.origin}`, '--test-relay-info',
  ], { stdio: ['ignore', 'pipe', 'inherit'] });
  const base = (await once(child.stdout, 'data'))[0].toString().trim();
  const { context, errors } = await observingContext(base);
  let phase = 'cold';
  try {
    fixture.reset();
    const first = await context.newPage();
    await seed(first, base, fixture.context);
    await first.goto(base);
    await first.locator('.acct.out').click();
    const coldStart = Date.now();
    await first.locator(`${accounts} [data-f="extension"]`).click();
    const firstId = fixture.notes[0].id;
    const coldPaintMs = await paint(first, firstId, coldStart);
    const coldWorker = await first.evaluate(() => window.followingWorkerName);
    assert.equal(typeof coldWorker, 'string');
    const second = await context.newPage();
    await second.goto(base);
    await probe(second);
    const initial = fixture.notes.filter((e) => e.id !== fixture.hole.id);
    const coldRows = await coverage(second, initial.map((e) => e.id));
    await first.close();
    assert.equal(await coverage(second, initial.map((e) => e.id)), initial.length);
    const checkpointAt = Date.now();
    let stored;
    while (!stored && Date.now() - checkpointAt < timeout) {
      stored = await readCheckpoint(second, firstId);
      if (!stored) await second.waitForTimeout(100);
    }
    assert(stored, "signed note checkpoint was never committed");
    const row = JSON.parse(stored);
    assert.equal(Array.isArray(row) ? row[7] : row.sig, fixture.notes[0].sig);
    assert.equal(await readCheckpoint(second, fixture.hole.id), null);
    const holding = await context.newPage();
    await holding.goto(base + '/LICENSE.txt');
    await second.close();
    const cold = metrics(fixture.wire);
    const warmAt = fixture.wire.length;
    phase = 'warm';
    fixture.warm();
    const warmStart = Date.now();
    await holding.goto(base + '/?following-reload=1');
    const warmPaintMs = await paint(holding, firstId, warmStart);
    assert.equal(await holding.evaluate(() => window.followingWorkerName), coldWorker + '-following-reload');
    const cachePaintBeforeWireNote = !fixture.wire.slice(warmAt).some((r) => r.dir === 'in' && r.event === firstId);
    assert(cachePaintBeforeWireNote, 'warm Home did not paint the committed note before relay replay');
    fixture.release();
    await probe(holding);
    const warmRows = await coverage(holding, fixture.notes.map((e) => e.id));
    const warm = metrics(fixture.wire.slice(warmAt));
    await holding.close();
    report[arm] = { coldPaintMs, warmPaintMs, cachePaintBeforeWireNote, coldRows, warmRows, cold, warm,
      connectionCount: fixture.sockets(), errors: [...errors, ...fixture.errors] };
    assert.deepEqual(report[arm].errors, []);
  } catch (error) {
    report[arm] ??= { failure: `${phase}: ${error}`, partial: metrics(fixture.wire),
      errors: [...errors, ...fixture.errors] };
    throw error;
  } finally {
    fixture.release();
    await context.close();
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
  }
}

try {
  const failures = [];
  for (const [arm, dist] of [['whole', process.argv[2]], ['shards', process.argv[3]]]) {
    try { await scenario(arm, dist); }
    catch (error) { failures.push(new Error(`${arm}: ${error.message}`, { cause: error })); }
  }
  if (failures.length) throw new AggregateError(failures, 'Following browser fixture failed');
  const routeSets = {};
  for (const { route, frame } of report.shards.cold.followingFrames) {
    const sets = (routeSets[route] ??= []);
    sets.push(...frame.slice(2).filter(following).map((f) => f.authors));
  }
  const advertised = (route) => fixture.context
    .filter((event) => event.kind === 10002 && event.tags.some(([, url]) => url.endsWith('/' + route)))
    .map((event) => event.pubkey).sort();
  for (const route of ['outbox-a', 'outbox-b', 'refused', 'lagging']) {
    const expected = advertised(route);
    assert(expected.length > 0 && routeSets[route]?.some((authors) =>
      authors.length === expected.length && expected.every((author) => authors.includes(author))),
    'missing signed author selector for ' + route);
  }
  const recovery = [...advertised('refused'), ...advertised('lagging')];
  assert(routeSets['general-a']?.some((authors) => recovery.every((author) => authors.includes(author))));
  assert(report.shards.warm.followingFrames.some((r) => r.frame.slice(2)
    .some((f) => following(f) && f.until !== undefined)));
  console.log('ok signed Following sharding in Chromium');
} finally {
  await browser.close();
  await fixture.close();
  await writeFile(output, JSON.stringify(report, null, 2));
}
