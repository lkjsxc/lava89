import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as forward } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bech32 } from '@scure/base';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { signed } from '../../scripts/nostr/test-fixture.mjs';
import { commitRailHistory, verifiedRecord } from './smoke-rail-history.mjs';
import { seedLayouts } from './smoke-seed.mjs';
import { installExtension } from './smoke-visitors.mjs';

const baseline = process.argv.includes('--baseline');
const repo = resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(join(tmpdir(), 'napplet-upgrade-'));
const now = Math.floor(Date.now() / 1000);
const identifier = 'cache-upgrade-fixture';
const fixture = (version, created) => {
  const html = `<!doctype html><p id="proof">${version}</p><button id="write">Write</button><button id="read">Read</button><output></output><script>
  napplet.shell.ready().then(() => document.querySelector('#proof').dataset.ready = 'yes');
  document.querySelector('#write').onclick = async () => {
    await napplet.storage.setItem('proof', 'preserved');
    document.querySelector('output').textContent = await napplet.storage.getItem('proof');
  };
  document.querySelector('#read').onclick = async () => {
    document.querySelector('output').textContent = (await napplet.storage.getItem('proof')) ?? 'empty';
  };</script>`;
  const hash = createHash('sha256').update(html).digest('hex');
  const event = signed('Cache upgrade fixture', '', created, {
    kind: 35129,
    tags: [
      ['d', identifier],
      ['title', 'Cache upgrade fixture'],
      ['server', 'https://fixture.example'],
      ['x', hash],
    ],
  });
  return { html, hash, event };
};
const old = fixture('old', now - 60);
const next = fixture('new', now);
const tlv = (tag, bytes) => Buffer.concat([Buffer.from([tag, bytes.length]), bytes]);
const ref = bech32.encode(
  'naddr',
  bech32.toWords(
    Buffer.concat([
      tlv(0, Buffer.from(identifier)),
      tlv(2, Buffer.from(old.event.pubkey, 'hex')),
      tlv(3, Buffer.from('00008939', 'hex')),
    ]),
  ),
  5000,
);
// Napplet Home has no address field (owner, 2026-12-13): a napplet's /open/ link pasted into New tab opens it.
const pasteNapplet = async (scope, ref) => {
  const field = scope.locator('.view[data-kind="new"]:visible input[type="search"]');
  await field.fill(`https://lava89.lkjsxc.com/open/${ref}`);
  await field.press('Enter');
};
let upgraded = false;
let requests = 0;
let oldHits = 0;
let newHits = 0;
const relay = fakeRelay({
  request(socket, sub, filters) {
    if (!filters.some((filter) => filter['#d']?.includes(identifier))) return false;
    requests++;
    // An ordinary finite relay read, deliberately slower than warm disk replay.
    setTimeout(() => {
      try {
        socket.send(JSON.stringify(['EVENT', sub, (upgraded ? next : old).event]));
        socket.send(JSON.stringify(['EOSE', sub]));
      } catch {}
    }, 350);
    return true;
  },
});
let upstream;
const http = createServer((request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  if (path === '/fixture-blob/' + old.hash) {
    oldHits++;
    if (upgraded) return response.writeHead(404, { 'cache-control': 'no-store' }).end();
    return response
      .writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' })
      .end(old.html);
  }
  if (path === '/fixture-blob/' + next.hash) {
    newHits++;
    return response
      .writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' })
      .end(next.html);
  }
  const proxy = forward(new URL(request.url, upstream), { method: request.method }, (reply) => {
    response.writeHead(reply.statusCode, reply.headers);
    reply.pipe(response);
  });
  proxy.on('error', () => response.destroy());
  response.on('close', () => proxy.destroy());
  request.pipe(proxy);
});
const sockets = new WebSocketServer({ server: http });
sockets.on('connection', (socket) =>
  relay.route({
    send: (text) => socket.send(text),
    onMessage: (fn) => socket.on('message', fn),
    onClose: (fn) => socket.on('close', fn),
  }),
);
let browser, server;
try {
  cpSync(join(repo, 'dist'), temp, { recursive: true });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const origin = `http://127.0.0.1:${http.address().port}`;
  const relayUrl = origin.replace('http:', 'ws:');
  const hook = `const artifactFetch = self.fetch.bind(self);
  self.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input, location);
    if (${JSON.stringify([old.hash, next.hash])}.includes(url.pathname.slice(1)))
      return artifactFetch(new Request(location.origin + '/fixture-blob' + url.pathname, input));
    if (url.origin !== location.origin) return Promise.reject(new Error('Public fetch blocked'));
    return artifactFetch(input, init);
  };
  const NativeSocket = self.WebSocket;
  self.WebSocket = class extends NativeSocket {
    constructor(url, protocols) {
      if (new URL(url).origin !== '${relayUrl}') throw new Error('Public relay blocked');
      super(url, protocols);
    }
  };`;
  for (const name of readdirSync(temp).filter((name) =>
    /^engine-(shared|worker)-[a-f0-9]{16}\.js$/.test(name),
  )) {
    const path = join(temp, name);
    const source = readFileSync(path, 'utf8');
    rmSync(path);
    writeFileSync(path, `${hook}\n${source}`);
  }
  server = spawn(
    process.execPath,
    ['scripts/serve.ts', `--dist=${temp}`, '--port=0', `--test-relay=${relayUrl}`],
    { cwd: join(repo, 'web') },
  );
  const [printed] = await once(server.stdout, 'data');
  upstream = String(printed).trim();
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'en-US',
    serviceWorkers: 'block',
  });
  await seedLayouts(ctx);
  await ctx.addInitScript(() => {
    if (location.protocol === 'http:')
      Object.defineProperty(globalThis, 'SharedWorker', { value: undefined });
  });
  await installExtension(ctx, relayUrl, old.event.pubkey, []);
  await ctx.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  const child = (page) =>
    page
      .frameLocator('iframe.napplet-frame:visible')
      .frameLocator('iframe[sandbox="allow-scripts"]');
  const open = async (page, address) => {
    await page
      .locator('.bar')
      .getByTitle(/^New tab/)
      .click();
    await pasteNapplet(page, address);
  };
  const page = await ctx.newPage();
  await page.goto(origin);
  await open(page, ref);
  await child(page).locator('#proof[data-ready=yes]').waitFor({ timeout: 15000 });
  assert.equal(await child(page).locator('#proof').textContent(), 'old');
  await child(page).locator('#write').click();
  await child(page).locator('output').getByText('preserved').waitFor();
  const layout = await page.evaluate(() => localStorage.getItem('lkjstr:layout:guest'));
  console.log('old revision mounted, wrote NAP-STORAGE and saved layout:', layout);
  // Close the old document and dedicated worker. Seed the real verified durable row
  // (the record shape used by the warm-start history checks), not a mocked response.
  await page.close();
  const seed = await ctx.newPage();
  await seed.route(origin + '/seed-cache', (route) => route.fulfill({ body: '' }));
  await seed.goto(origin + '/seed-cache');
  const seeded = await commitRailHistory(seed, [verifiedRecord(old.event)], {
    sample: [old.event.id],
  });
  assert.ok(seeded.retained);
  const before = { oldHits, newHits, requests };
  upgraded = true;
  await seed.goto(origin);
  const proof = child(seed).locator('#proof[data-ready=yes]');
  if (baseline) {
    await seed.locator('.napplet-state button').waitFor({ timeout: 18000 });
    assert.ok(oldHits > before.oldHits);
    assert.equal(requests, before.requests);
    assert.equal(newHits, before.newHits);
    console.log('baseline: cached old digest attempted, new digest never fetched', {
      before,
      oldHits,
      newHits,
      requests,
    });
    // Delete only the disposable fixture's stale public event, not workspace or storage.
    await seed.goto(origin + '/seed-cache');
    await commitRailHistory(seed, [], { evicted: [old.event.id] });
    await seed.goto(origin);
  }
  await proof.waitFor({ timeout: 18000 });
  assert.equal(await proof.textContent(), 'new');
  assert.equal(await seed.evaluate(() => localStorage.getItem('lkjstr:layout:guest')), layout);
  assert.equal(newHits, before.newHits + 1);
  if (!baseline) {
    assert.equal(oldHits, before.oldHits);
    assert.equal(requests, before.requests + 1);
  }
  // Third-party digests intentionally have distinct storage namespaces. The old
  // namespace must remain present, and the new revision starts with its own values.
  await child(seed).locator('#read').click();
  await child(seed).locator('output').getByText('empty').waitFor();
  await child(seed).locator('#write').click();
  await child(seed).locator('output').getByText('preserved').waitFor();
  // A fresh document must resolve the same current named revision and access its shared data. Opening a running
  // napplet again only brings its tab forward (open-tab.ts, sameNapplet), so close the tab first.
  await seed.locator('.pane.cur .tab.active').click({ button: 'middle' });
  await child(seed).locator('#proof').waitFor({ state: 'detached' });
  await open(seed, ref);
  await proof.waitFor({ timeout: 15000 });
  assert.equal(await proof.textContent(), 'new');
  await child(seed).locator('#read').click();
  await child(seed).locator('output').getByText('preserved').waitFor();
  // The verified new artifact comes from the worker's digest-keyed cache (worker_napplet_cache.rs), not the server.
  assert.equal(newHits, before.newHits + 1);
  if (!baseline) assert.equal(oldHits, before.oldHits);
  const preserved = await seed.evaluate(async (hash) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('lkjstr-napplets', 2);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction('napplets');
      const store = tx.objectStore('napplets');
      return await new Promise((resolve, reject) => {
        const cursor = store.openCursor();
        cursor.onerror = () => reject(cursor.error);
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return resolve(false);
          if (
            String(row.key).includes(hash) &&
            row.value.items.some((item) => item[1] === 'proof' && item[2] === 'preserved')
          )
            return resolve(true);
          row.continue();
        };
      });
    } finally {
      db.close();
    }
  }, old.hash);
  assert.ok(preserved);
  console.log('ok napplet cache upgrade', { before, oldHits, newHits, requests, preserved });
} finally {
  await browser?.close();
  server?.kill();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  http.closeAllConnections();
  http.close();
  rmSync(temp, { recursive: true, force: true });
}
