// Real release SharedWorker on an isolated, seeded IndexedDB. Counts census
// starts, not wall time, so slow hosts do not create a performance false alarm.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { resolve, extname } from 'node:path';
import { chromium } from 'playwright-core';
import { schnorr } from '@noble/curves/secp256k1.js';

const dist = resolve(process.env.LKJSTR_SMOKE_DIST || 'dist');
const worker = (await readdir(dist)).find((name) => /^engine-shared-.*\.js$/.test(name));
assert(worker, 'release SharedWorker asset missing');
const probe = `
let scans=0;
const open=IDBObjectStore.prototype.openCursor;
IDBObjectStore.prototype.openCursor=function(range,...args){
  if(this.name==='events' && range==null) scans++;
  return open.call(this,range,...args);
};
self.WebSocket=class { constructor(){throw Error('fixture has no network');} };
self.addEventListener('connect',e=>{
  const port=e.ports[0];
  port.addEventListener('message',m=>{
    if(m.data?.t==='__retentionProbe')port.postMessage({t:'__retentionProbe',scans});
  });
});
`;
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/') {
      res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Retention fixture</title>');
      return;
    }
    assert(/^\/[\w.-]+$/.test(path));
    const body = await readFile(resolve(dist, path.slice(1)));
    res.writeHead(200, { 'content-type': extname(path) === '.wasm' ? 'application/wasm' : 'text/javascript' });
    res.end(path === '/' + worker ? Buffer.concat([Buffer.from(probe), body]) : body);
  } catch {
    res.writeHead(404).end();
  }
});
let browser;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const secret = Buffer.alloc(32, 3);
  const pubkey = Buffer.from(schnorr.getPublicKey(secret)).toString('hex');
  const created_at = Math.floor(Date.now() / 1000) - 60;
  const events = Array.from({ length: 20500 }, (_, i) => {
    const content = 'Retention fixture ' + i;
    const id = createHash('sha256').update(JSON.stringify([0, pubkey, created_at, 1, [], content])).digest();
    const event = { id: id.toString('hex'), pubkey, created_at, kind: 1, tags: [], content,
      sig: Buffer.from(schnorr.sign(id, secret)).toString('hex') };
    return { id: event.id, created_at, kind: 1, raw: JSON.stringify(event) };
  });
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto(origin);
  await page.evaluate(async () => {
    window.db = await new Promise((ok, bad) => {
      const req = indexedDB.open('lkjstr-wasm', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('events', { keyPath: 'id' }).createIndex('created_at', 'created_at');
        req.result.createObjectStore('kv');
      };
      req.onsuccess = () => ok(req.result);
      req.onerror = () => bad(req.error);
    });
  });
  for (let i = 0; i < events.length; i += 1000) {
    await page.evaluate(rows => new Promise((ok, bad) => {
      const tx = window.db.transaction('events', 'readwrite');
      tx.oncomplete = ok;
      tx.onerror = () => bad(tx.error);
      const store = tx.objectStore('events');
      for (const row of rows) store.put(row);
    }), events.slice(i, i + 1000));
  }
  await page.evaluate(asset => {
    window.db.close();
    const worker = new SharedWorker('/' + asset, { type: 'module' });
    window.probeWorker = worker;
    window.scans = 0;
    window.ready = false;
    worker.port.onmessage = ({ data }) => {
      if (data.t === 'ready') window.ready = true;
      if (data.t === '__retentionProbe') window.scans = data.scans;
    };
    worker.port.start();
  }, worker);
  await page.waitForFunction(() => window.ready, {}, { timeout: 180000 });
  await page.evaluate(async () => {
    window.probeWorker.port.postMessage({ t: 'relays', relays: [] });
    window.db = await new Promise((ok, bad) => {
      const req = indexedDB.open('lkjstr-wasm');
      req.onsuccess = () => ok(req.result);
      req.onerror = () => bad(req.error);
    });
  });
  const deadline = Date.now() + 180000;
  let last;
  while (Date.now() < deadline) {
    last = await page.evaluate(async () => {
      const request = req => new Promise((ok, bad) => {
        req.onsuccess = () => ok(req.result);
        req.onerror = () => bad(req.error);
      });
      window.probeWorker.port.postMessage({ t: '__retentionProbe' });
      const tx = window.db.transaction(['events', 'kv']);
      const [count, raw] = await Promise.all([
        request(tx.objectStore('events').count()),
        request(tx.objectStore('kv').get('durable-gdsf-v1')),
      ]);
      return { count, state: raw ? JSON.parse(raw) : null, scans: window.scans };
    });
    assert(last.scans <= 3, 'repeated full durable census: ' + JSON.stringify(last));
    if (last.count === 19000 && last.state?.initialized && !last.state.epoch) break;
    await new Promise(ok => setTimeout(ok, 250));
  }
  assert.equal(last?.count, 19000, JSON.stringify(last));
  assert.equal(last.state.epoch, null, 'epoch did not finish');
  console.log('ok retention CPU', JSON.stringify(last));
} finally {
  await browser?.close();
  server.close();
}
