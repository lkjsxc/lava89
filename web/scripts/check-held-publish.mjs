// Owner Post 211862: right after opening lava89 a post went out at once; after a while it took tens of seconds. A page
// held open with hundreds of followed authors, a live stream on six loopback relays and a notifications column
// reproduces it: the page's own reports (rows marked seen, a feed following its head) kept the Worker "engaged", so it
// redrew every view every 75 ms and read-planned at once, and each redraw settled every row of a window that keeps
// growing while it follows the head. A Send waited behind that work. Check: posts pressed at the given minutes reach a
// relay within the limit. Usage: TMPDIR=<short> node web/scripts/check-held-publish.mjs  (dist: LKJSTR_SMOKE_DIST or dist)
// Env: HELD_AT=minutes (default 1,3,5,10), HELD_AUTHORS (300), HELD_RATE notes per second (6), HELD_LIMIT ms (5000),
// HELD_HIDDEN=1 and HELD_BLIP=1 (below).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { matchesRelayFilter } from '../../scripts/browser-relay.mjs';
import { seedLayouts } from './smoke-seed.mjs';

const repo = resolve(import.meta.dirname, '../..');
const dist = resolve(process.env.LKJSTR_SMOKE_DIST ?? `${repo}/dist`);
const at = (process.env.HELD_AT ?? '1,3,5,10').split(',').map(Number);
const authorCount = Number(process.env.HELD_AUTHORS ?? 300);
const rate = Number(process.env.HELD_RATE ?? 6);
const limit = Number(process.env.HELD_LIMIT ?? 5000);
const hex = (b) => Buffer.from(b).toString('hex');
const pub = (key) => hex(schnorr.getPublicKey(key));
function sign(key, { kind, created_at, tags = [], content = '' }) {
  const pubkey = pub(key);
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  return {
    id,
    pubkey,
    kind,
    created_at,
    tags,
    content,
    sig: hex(schnorr.sign(Buffer.from(id, 'hex'), key)),
  };
}
const now = () => Math.floor(Date.now() / 1000);

// ---- six relays over one store: every author writes to all of them, as busy follows do ----
const names = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'];
const store = [];
const ids = new Set();
const sockets = new Set();
const okAt = new Map(); // event id -> first OK sent (ms)
function deliver(event) {
  if (ids.has(event.id)) return;
  ids.add(event.id);
  store.push(event);
  for (const s of sockets)
    for (const [sub, filters] of s.subs)
      if (filters.some((f) => matchesRelayFilter(event, f))) s.send(['EVENT', sub, event]);
}
const http = createServer((_q, res) => {
  res.writeHead(200, {
    'Content-Type': 'application/nostr+json',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify({ limitation: { max_limit: 500 } }));
});
const wss = new WebSocketServer({ noServer: true });
http.on('upgrade', (req, socket, head) => {
  if (!names.includes(req.url.slice(1))) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    const s = { subs: new Map(), send: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)) };
    sockets.add(s);
    ws.on('close', () => sockets.delete(s));
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg[0] === 'REQ') {
        const [, sub, ...filters] = msg;
        s.subs.set(sub, filters);
        const seen = new Set();
        for (const f of filters) {
          const hits = store
            .filter((e) => matchesRelayFilter(e, f))
            .sort((a, b) => b.created_at - a.created_at);
          for (const e of hits.slice(0, Math.min(f.limit ?? 500, 500)))
            if (!seen.has(e.id)) seen.add(e.id), s.send(['EVENT', sub, e]);
        }
        s.send(['EOSE', sub]);
      } else if (msg[0] === 'CLOSE') s.subs.delete(msg[1]);
      else if (msg[0] === 'EVENT') {
        const e = msg[1];
        if (!okAt.has(e.id)) okAt.set(e.id, Date.now());
        s.send(['OK', e.id, true, '']);
        deliver(e);
      }
    });
  });
});
http.listen(0, '127.0.0.1');
await once(http, 'listening');
const relayBase = `ws://127.0.0.1:${http.address().port}`;
const urls = names.map((n) => `${relayBase}/${n}`);

// ---- followed authors with profiles, relay lists and two days of notes; a reader who follows them all ----
const key = schnorr.utils.randomSecretKey();
const pubkey = pub(key);
const authors = Array.from({ length: authorCount }, () => schnorr.utils.randomSecretKey());
const start = now();
for (const [i, a] of authors.entries()) {
  deliver(
    sign(a, {
      kind: 0,
      created_at: start - 86_400,
      content: JSON.stringify({ name: `author ${i}` }),
    }),
  );
  const mine = urls.filter((_, j) => (i + j) % 3 !== 0);
  deliver(sign(a, { kind: 10002, created_at: start - 86_400, tags: mine.map((u) => ['r', u]) }));
  for (let n = 0; n < 8; n++)
    deliver(
      sign(a, {
        kind: 1,
        created_at: start - 172_800 + (((i * 8 + n) * 37) % 172_800),
        content: `note ${i}.${n}`,
      }),
    );
}
deliver(sign(key, { kind: 3, created_at: start - 3600, tags: authors.map((a) => ['p', pub(a)]) }));
deliver(sign(key, { kind: 10002, created_at: start - 3600, tags: urls.map((u) => ['r', u]) }));
deliver(sign(key, { kind: 0, created_at: start - 3600, content: '{"name":"held reader"}' }));
let streamed = 0;
const stream = setInterval(() => {
  const a = authors[Math.floor(Math.random() * authors.length)];
  const recent = store.at(-1 - Math.floor(Math.random() * 50));
  const tags =
    streamed % 10 === 0
      ? [['p', pubkey]]
      : streamed % 4 === 0
        ? [
            ['e', recent.id],
            ['p', recent.pubkey],
          ]
        : [];
  deliver(
    sign(a, {
      kind: streamed % 7 === 0 ? 7 : 1,
      created_at: now(),
      tags,
      content: streamed % 7 === 0 ? '+' : `live ${streamed}`,
    }),
  );
  streamed++;
}, 1000 / rate);

// ---- the page: production build, NIP-07 reader, home / notifications / compose / global tiles ----
const server = spawn(
  process.execPath,
  ['web/scripts/serve.ts', `--dist=${dist}`, '--port=0', `--test-relay=${relayBase}`],
  {
    cwd: repo,
    stdio: ['ignore', 'pipe', 'inherit'],
  },
);
const base = (await once(server.stdout, 'data')).map(String)[0].trim();
const chrome =
  process.env.LAVA89_CHROME ?? (await import('../../scripts/newest-chrome.mjs')).newestChrome();
const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  locale: 'en-US',
  serviceWorkers: 'block',
});
await ctx.route('**/*', (r) =>
  r.request().url().startsWith(`${base}/`) ? r.continue() : r.abort(),
);
await seedLayouts(ctx);
await ctx.addInitScript(
  ({ urls, pubkey }) => {
    const list = JSON.stringify(
      urls.map((url) => ({ url, read: true, write: true, search: true })),
    );
    for (const k of ['', pubkey]) localStorage.setItem(`lkjstr:relays:${k}`, list);
    window.nostr = { getPublicKey: async () => pubkey, signEvent: (e) => window.probeSign(e) };
    // Worker stats on request, for the report: how long the Send waited in the Worker's queue.
    window.probe = { stats: new Map() };
    // The engine runs in a SharedWorker where the browser has one, else in a Worker.
    const listen = (port) => {
      window.probe.port = port;
      port.addEventListener('message', ({ data }) => {
        if (data?.t === 'stats' && String(data.req).startsWith('held'))
          window.probe.stats.set(data.req, data.stats);
      });
    };
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...a) {
        super(...a);
        if (String(a[0]).includes('engine')) listen(this);
      }
    };
    const NativeShared = window.SharedWorker;
    if (NativeShared)
      window.SharedWorker = class extends NativeShared {
        constructor(...a) {
          super(...a);
          if (String(a[0]).includes('engine')) listen(this.port);
        }
      };
  },
  { urls, pubkey },
);
await ctx.exposeFunction('probeSign', (e) => sign(key, e));
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const t0 = Date.now();
const results = [];
try {
  await page.goto(base);
  await page.locator('.acct.out').click();
  await page.locator('[data-f="extension"]:visible').click();
  await page.locator('.acct:not(.out)').waitFor({ timeout: 60_000 });
  // HELD_HIDDEN=1: the page reports itself hidden between posts (another tab in front) and visible again just before
  // each post. Headless Chrome keeps pages visible, so this covers the app's own hidden handling, not timer throttling.
  const hidden = process.env.HELD_HIDDEN === '1';
  const setVisible = (on) =>
    page.evaluate((on) => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (on ? 'visible' : 'hidden'),
      });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => !on });
      document.dispatchEvent(new Event('visibilitychange'));
    }, on);
  if (hidden) await setVisible(false);
  for (const minute of at) {
    // HELD_BLIP=1: the network drops for 5 s half a minute before each post, as when a laptop changes networks.
    const blipAt = t0 + minute * 60_000 - 30_000;
    if (process.env.HELD_BLIP === '1' && blipAt > Date.now()) {
      await wait(blipAt - Date.now());
      await ctx.setOffline(true);
      await wait(5_000);
      await ctx.setOffline(false);
    }
    // HELD_TRACE=<path prefix>: a Chrome trace (Worker CPU profile) for the 25 s before each post and the post.
    const traceStart = t0 + minute * 60_000 - 25_000;
    if (process.env.HELD_TRACE && traceStart > Date.now()) {
      await wait(traceStart - Date.now());
      await browser.startTracing(page, {
        path: `${process.env.HELD_TRACE}-${minute}.json`,
        categories: ['toplevel', 'v8.execute', 'disabled-by-default-v8.cpu_profiler'],
      });
    }
    await wait(Math.max(0, t0 + minute * 60_000 - Date.now()));
    if (hidden) {
      await setVisible(true);
      await wait(300);
    }
    const view = page.locator('.view[data-kind="compose"]:visible');
    const text = `held post ${minute} ${Date.now()}`;
    await view.locator('textarea').fill(text);
    const press = Date.now();
    await view.getByRole('button', { name: 'Post', exact: true }).click();
    const sent = await page
      .waitForFunction(
        () => {
          const p = document.querySelector('.view[data-kind="compose"] .csend')?.dataset.phase;
          return p === 'sent' || p === 'failed' ? [Date.now(), p] : 0;
        },
        null,
        { timeout: 60_000, polling: 50 },
      )
      .then((h) => h.jsonValue())
      .catch(() => null);
    const mine = store.find((e) => e.pubkey === pubkey && e.content === text);
    const ok = mine && okAt.get(mine.id);
    const full = await page
      .evaluate(async (req) => {
        window.probe.port.postMessage({ t: 'stats', req });
        for (let i = 0; i < 150 && !window.probe.stats.has(req); i++)
          await new Promise((r) => setTimeout(r, 100));
        return window.probe.stats.get(req) ?? null;
      }, `held${press}`)
      .catch(() => null);
    // HELD_STATS=<path prefix>: the Worker's full stats after each post, for diagnosis.
    if (process.env.HELD_STATS && full)
      writeFileSync(`${process.env.HELD_STATS}-${minute}.json`, JSON.stringify(full));
    const stats = full?.signing?.recent?.at(-1) ?? null;
    if (process.env.HELD_TRACE && traceStart > t0) await browser.stopTracing();
    const row = {
      minute,
      firstOkMs: ok ? ok - press : null,
      sentMs: sent ? sent[0] - press : null,
      phase: sent?.[1] ?? 'none',
      workerQueueMs: stats ? Math.round(stats.receivedMs - stats.enqueueMs) : null,
      streamed,
      stored: store.length,
    };
    results.push(row);
    console.log(JSON.stringify(row));
    if (hidden) await setVisible(false);
  }
} finally {
  clearInterval(stream);
  await browser.close();
  server.kill();
  http.close();
  for (const c of wss.clients) c.terminate();
}
assert.deepEqual(errors, [], 'page errors');
for (const r of results) {
  assert.equal(r.phase, 'sent', `post at ${r.minute} min: ${r.phase}`);
  assert.ok(
    r.firstOkMs !== null && r.firstOkMs <= limit,
    `post at ${r.minute} min reached a relay in ${r.firstOkMs} ms (limit ${limit})`,
  );
}
console.log(`held publish: ${results.length} posts within ${limit} ms over ${at.at(-1)} min`);
process.exit(0);
