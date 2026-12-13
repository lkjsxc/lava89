import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as forward } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { bech32 } from '@scure/base';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { signed } from '../../scripts/nostr/test-fixture.mjs';
import { checkRetryCases } from './smoke-napplet-retry-cases.mjs';
import { seedLayouts } from './smoke-seed.mjs';
import { installExtension } from './smoke-visitors.mjs';

const baseline = process.argv.includes('--baseline');
const repo = resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(join(tmpdir(), 'napplet-retry-'));
const now = Math.floor(Date.now() / 1000);
const hintA = 'https://first.fixture.example';
const hintB = 'https://second.fixture.example';
// The author's hints, then the default Blossom servers in engine::feedback::BLOSSOM_SERVERS order (blossom.band last
// since a60fb36f5).
const sources = [
  hintA,
  hintB,
  'https://blossom.primal.net',
  'https://nostrcheck.me',
  'https://blossom.band',
];
const cases = new Map();
const fixtures = new Map();
const errors = [];
const actor = signed('Retry fixture account', '', now);
function fixture(name, policy) {
  const html = `<!doctype html><p id="proof">fixture ${name}</p>${policy === 'sandbox' ? '<link rel="preconnect" href="https://forbidden.example">' : ''}<script>napplet.shell.ready().then(() => document.querySelector('#proof').dataset.ready = 'yes');</script>`;
  const hash = createHash('sha256').update(html).digest('hex');
  const event = signed(name, '', now, {
    kind: 35129,
    tags: [
      ['d', name],
      ['title', name],
      ['server', hintA],
      ['server', hintB],
      ...(policy === 'manifest' ? [] : [['x', hash]]),
    ],
  });
  const ref = bech32.encode(
    'nevent',
    bech32.toWords(Buffer.concat([Buffer.from([0, 32]), Buffer.from(event.id, 'hex')])),
    5000,
  );
  const item = { html, hash, event, ref, policy, hits: [], reqs: 0, aborts: 0, stalls: 0 };
  cases.set(hash, item);
  fixtures.set(event.id, item);
  return item;
}
// Napplet Home has no address field (owner, 2026-12-13): a napplet's /open/ link pasted into New tab opens it.
const pasteNapplet = async (scope, ref) => {
  const field = scope.locator('.view[data-kind="new"]:visible input[type="search"]');
  await field.fill(`https://lava89.lkjsxc.com/open/${ref}`);
  await field.press('Enter');
};
const recovery = fixture('recover', 'recover');
const fallback = fixture('fallback', 'fallback');
const missing = fixture('lookup', 'lookup');
const exhausted = fixture('exhaust', 'exhaust');
const corrupt = fixture('corrupt', 'hash');
const invalid = fixture('invalid', 'manifest');
const sandbox = fixture('sandbox', 'sandbox');
const closing = fixture('closing', 'stall');
const hiding = fixture('hiding', 'stall');
const bootstrap = fixture('bootstrap', 'ok');
const slow = fixture('deadline', 'slow');

const relay = fakeRelay({
  request(socket, sub, filters) {
    const item = [...fixtures.values()].find(({ event }) =>
      filters.some((filter) => filter.ids?.includes(event.id)),
    );
    if (!item) return false;
    item.reqs++;
    if (item.policy !== 'lookup' || item.reqs > 1) {
      socket.send(JSON.stringify(['EVENT', sub, item.event]));
    }
    socket.send(JSON.stringify(['EOSE', sub]));
    return true;
  },
});
let upstream;
const http = createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (!url.pathname.startsWith('/fixture-blob/')) {
    const proxy = forward(new URL(request.url, upstream), { method: request.method }, (reply) => {
      response.writeHead(reply.statusCode, reply.headers);
      reply.pipe(response);
    });
    proxy.on('error', () => response.destroy());
    response.on('close', () => proxy.destroy());
    request.pipe(proxy);
    return;
  }
  const item = cases.get(url.pathname.slice('/fixture-blob/'.length));
  if (!item) return response.writeHead(404).end();
  const origin = url.searchParams.get('origin');
  item.hits.push(origin);
  if ((item.policy === 'stall' && item.hits.length > sources.length) || item.policy === 'slow') {
    item.stalls++;
    response.on('close', () => {
      if (!response.writableEnded) item.aborts++;
    });
    return; // AbortController must close the pending HTTP request.
  }
  if (
    item.policy === 'exhaust' ||
    ((item.policy === 'recover' || item.policy === 'stall') &&
      item.hits.length <= sources.length) ||
    (item.policy === 'fallback' && origin === hintA)
  ) {
    return response.writeHead(503, { 'cache-control': 'no-store' }).end();
  }
  response
    .writeHead(200, { 'cache-control': 'no-store', 'content-type': 'text/html' })
    .end(item.policy === 'hash' ? 'wrong artifact bytes' : item.html);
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
const wait = async (predicate, description, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (predicate()) return;
    await delay(30);
  }
  throw Error(`Timed out: ${description}`);
};
try {
  cpSync(process.env.LKJSTR_SMOKE_DIST ?? join(repo, 'dist'), temp, { recursive: true });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const origin = `http://127.0.0.1:${http.address().port}`;
  const relayUrl = origin.replace('http:', 'ws:');
  // Rewrite only fixture artifact downloads to real loopback HTTP requests.
  const hook = `const nativeFetch = self.fetch.bind(self);
  self.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input, location);
    if (${JSON.stringify([...cases.keys()])}.includes(url.pathname.slice(1))) {
      return nativeFetch(new Request(location.origin + '/fixture-blob' + url.pathname + '?origin=' + encodeURIComponent(url.origin), input));
    }
    if (url.origin !== location.origin) return Promise.reject(new Error('Public fetch blocked'));
    return nativeFetch(input, init);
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
  const base = origin;
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  async function run(item, check) {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: 'en-US',
      serviceWorkers: 'block',
    });
    try {
      await seedLayouts(ctx);
      await ctx.addInitScript(() => {
        if (location.protocol !== 'http:') return;
        Object.defineProperty(globalThis, 'SharedWorker', { value: undefined });
        // Audit the open-budget timer (12500 ms is unique to napplet opens).
        const deadlines = new Set();
        const schedule = window.setTimeout.bind(window);
        const cancel = window.clearTimeout.bind(window);
        window.setTimeout = (callback, ms, ...args) => {
          if (ms !== 12500 || typeof callback !== 'function')
            return schedule(callback, ms, ...args);
          const id = schedule(
            (...params) => {
              deadlines.delete(id);
              callback(...params);
            },
            ms,
            ...args,
          );
          deadlines.add(id);
          return id;
        };
        window.clearTimeout = (id) => {
          deadlines.delete(id);
          cancel(id);
        };
        window.nappletDeadlineCount = () => deadlines.size;
      });
      await installExtension(ctx, relayUrl, actor.pubkey, errors);
      await ctx.route('**/*', (route) =>
        new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
      );
      const page = await ctx.newPage();
      await page.goto(base);
      const tile = page.locator('.pane.cur');
      const ordinary = await tile.locator('.tab.active').getAttribute('data-view');
      await page
        .locator('.bar')
        .getByTitle(/^New tab/)
        .click();
      const open = async () => pasteNapplet(page, item.ref);
      const retry = page.locator('.napplet-state button');
      const proof = page
        .frameLocator('iframe.napplet-frame:visible')
        .frameLocator('iframe[sandbox="allow-scripts"]')
        .locator('#proof[data-ready=yes]');
      await check({ page, tile, ordinary, retry, proof, open });
    } finally {
      await ctx.close();
    }
  }

  await checkRetryCases({
    run,
    baseline,
    sources,
    hintA,
    hintB,
    errors,
    wait,
    liveRead: (item) => relay.activeFilters().some((filter) => filter.ids?.includes(item.event.id)),
    recovery,
    fallback,
    missing,
    exhausted,
    corrupt,
    invalid,
    sandbox,
    closing,
    hiding,
    bootstrap,
    slow,
  });
} finally {
  await browser?.close();
  server?.kill();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  http.closeAllConnections();
  http.close();
  rmSync(temp, { recursive: true, force: true });
}
