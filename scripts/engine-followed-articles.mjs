// Real Worker and loopback-only signed article fixtures. Count logical filters and physical REQs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { actsBoot, actsPage } from './engine-acts-boot.mjs';
import { matchesActFilter } from './engine-acts-relay.mjs';

const now = Math.floor(Date.now() / 1000);
const pk = seed => Buffer.from(schnorr.getPublicKey(Buffer.alloc(32, seed))).toString('hex');
function event(seed, kind, tags, age) {
  const pubkey = pk(seed), created_at = now - age, content = 'fixture';
  const id = createHash('sha256').update(JSON.stringify([0, pubkey, created_at, kind, tags, content])).digest('hex');
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), Buffer.alloc(32, seed))).toString('hex');
  return { id, pubkey, created_at, kind, tags, content, sig };
}
const authors = Array.from({ length: 12 }, (_, i) => pk(i + 2));
const list = event(1, 3, authors.map(p => ['p', p]), 60);
const article = (seed, identifier, age) => event(seed, 30023, [['d', identifier], ['title', identifier]], age);
const newest = article(2, 'first', 5);
const second = article(3, 'second', 15);
const third = article(4, 'third', 20);
const catalog = [
  list, newest, second, third, article(2, 'first', 40), article(1, 'own', 2), article(20, 'outside', 1),
  event(2, 30024, [['d', 'draft']], 3), event(3, 1, [], 4),
].sort((a, b) => b.created_at - a.created_at);

const assets = new Map([
  ['/lava89_engine.js', await readFile('tmp/engine-pkg/lava89_engine.js')],
  ['/lava89_engine_bg.wasm', await readFile('tmp/engine-pkg/lava89_engine_bg.wasm')],
  ['/worker.js', actsBoot('/lava89_engine.js')],
]);
const server = createServer((req, res) => {
  if (req.url === '/') return res.end('<!doctype html><title>Followed articles fixture</title>');
  if (req.url === '/relay') {
    res.setHeader('Content-Type', 'application/nostr+json');
    return res.end(JSON.stringify({ limitation: { max_limit: 200, max_filters: 8 } }));
  }
  const asset = assets.get(req.url);
  if (!asset) { res.statusCode = 404; return res.end(); }
  res.setHeader('Content-Type', req.url.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
  res.end(asset);
});
const relay = new WebSocketServer({ server, path: '/relay' });
const requests = [];
let forbidden = 0;
relay.on('connection', socket => socket.on('message', raw => {
  const [kind, id, ...filters] = JSON.parse(String(raw));
  if (kind === 'CLOSE') return;
  if (kind !== 'REQ' || requests.length >= 100) { forbidden++; return socket.close(); }
  requests.push({ id, filters });
  for (const f of filters) for (const e of catalog.filter(e => matchesActFilter(e, f)).slice(0, f.limit ?? 200))
    socket.send(JSON.stringify(['EVENT', id, e]));
  socket.send(JSON.stringify(['EOSE', id]));
}));
let browser;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'],
    ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}) });
  const page = await browser.newPage();
  await page.goto(origin);
  await page.evaluate(actsPage);
  const send = data => page.evaluate(data => window.actsWorker.postMessage(data), data);
  const rows = () => page.evaluate(() => window.acts.rows.articles ?? []);
  await page.waitForFunction(() => window.acts.ready, null, { timeout: 15000 });
  await send({ t: 'configure', config: { language: 'en', heuristics: false, prefetch: false } });
  await send({ t: 'relays', relays: [{ url: origin.replace('http:', 'ws:') + '/relay', read: true, write: false, search: false }] });
  await send({ t: 'open', sub: 'articles', query: { source: 'home', show: 'articles', account: pk(1) } });
  await send({ t: 'window', sub: 'articles', anchor: 'top', before: 0, after: 2 });
  await page.waitForFunction(ids => window.acts.rows.articles?.map(r => r.id).join(',') === ids.join(','),
    [newest.id, second.id], { timeout: 30000 });
  await send({ t: 'window', sub: 'articles', anchor: { key: third.id }, before: 0, after: 2 });
  await page.waitForFunction(id => window.acts.rows.articles?.[0]?.id === id, third.id, { timeout: 15000 });
  assert.deepEqual((await rows()).map(r => r.id), [third.id]);
  const articleReqs = requests.filter(r => r.filters.some(f => f.kinds?.length === 1 && f.kinds[0] === 30023));
  const articleFilters = articleReqs.flatMap(r => r.filters.filter(f => f.kinds?.length === 1 && f.kinds[0] === 30023));
  assert(articleReqs.length >= 1 && articleReqs.length <= 2, 'article REQ count ' + articleReqs.length);
  for (const f of articleFilters) {
    assert.deepEqual([...f.authors].sort(), [...authors].sort());
    assert(f.limit >= 1 && f.limit <= 200);
  }
  assert.equal(forbidden, 0);
  const state = await page.evaluate(() => ({ errors: window.acts.errors, guards: window.acts.guards }));
  assert.deepEqual(state, { errors: [], guards: [] });
  await send({ t: 'close', sub: 'articles' });
  console.log('ok followed articles loopback: ' + articleReqs.length + ' article REQs, ' +
    articleFilters.length + ' filters, 12 authors, ' + requests.length + ' total REQs');
} finally {
  await browser?.close();
  for (const socket of relay.clients) socket.terminate();
  relay.close();
  server.close();
}
