// Production Worker, disposable signed events, loopback relay only. The baseline runs the same scroll fixture.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import { schnorr } from '../../node_modules/@noble/curves/secp256k1.js';
import { WebSocketServer } from '../../node_modules/ws/wrapper.mjs';
import { matchesActFilter } from '../../scripts/engine-acts-relay.mjs';
import { bech32 } from './smoke-visitors.mjs';

const now = Math.floor(Date.now() / 1000) - 100;
function make(content, offset, tags = [], kind = 1, seed = 3) {
  const secret = Buffer.alloc(32, seed);
  const pubkey = Buffer.from(schnorr.getPublicKey(secret)).toString('hex');
  const created_at = now + offset;
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  return {
    id,
    pubkey,
    created_at,
    kind,
    tags,
    content,
    sig: Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), secret)).toString('hex'),
  };
}
const ref = (e) => 'nostr:' + bech32('note', e.id);
const label = (i) => 'Reference ' + String(i + 1).padStart(2, '0');
const chain = [make('Beyond the depth limit', -20)];
for (let i = 0; i < 5; i++) chain.push(make('Nested ' + i + '\n' + ref(chain.at(-1)), -19 + i));
const targets = Array.from({ length: 60 }, (_, i) =>
  make(
    label(i) + '\n' + (i === 5 ? ref(chain.at(-1)) : 'A readable card. '.repeat((i % 5) + 1)),
    i,
  ),
);
const missing = new Set([12, 37, 52]);
const late = new Map(
  [
    [1, 5000],
    [28, 3500],
    [56, 4000],
  ].map(([i, delay]) => [targets[i].id, delay]),
);
const content = targets
  .slice(0, 50)
  .map((e, i) => (i % 3 === 0 ? 'See ' + ref(e) + ' here.' : ref(e)));
content.splice(10, 0, ref(targets[3]));
content.splice(31, 0, ref(targets[19]));
const root = make(
  'Sixty references\n' + content.join('\n') + '\nEnd of the words',
  90,
  targets.slice(50).map((e) => ['q', e.id]),
  1,
  4,
);
const profile = make(JSON.stringify({ name: 'Reference author' }), 0, [], 0);
const catalog = [root, profile, ...chain, ...targets.filter((_, i) => !missing.has(i))];
const targetIds = new Set(targets.map((e) => e.id));
let requests = 0;
let requested = new Set();
let ready = new Map();
let maxIds = 0;
const server = createServer((_, res) =>
  res.end(JSON.stringify({ limitation: { max_limit: 200, max_subscriptions: 50 } })),
);
const relayServer = new WebSocketServer({ server });
const sockets = new Set();
relayServer.on('connection', (socket) => {
  sockets.add(socket);
  const subs = new Map();
  socket.on('close', () => {
    sockets.delete(socket);
    for (const timer of subs.values()) clearTimeout(timer);
  });
  socket.on('message', (raw) => {
    const [type, id, ...filters] = JSON.parse(String(raw));
    if (type === 'CLOSE') {
      clearTimeout(subs.get(id));
      subs.delete(id);
      return;
    }
    if (type !== 'REQ') return;
    requests++;
    for (const f of filters) {
      maxIds = Math.max(maxIds, f.ids?.length ?? 0);
      for (const key of f.ids ?? []) if (targetIds.has(key)) requested.add(key);
    }
    clearTimeout(subs.get(id));
    const send = (data) => socket.readyState === 1 && socket.send(JSON.stringify(data));
    const hits = catalog.filter((e) =>
      filters.some(
        (f) =>
          // A reference event is not leaked by broad feeds: require a direct ID request.
          (e === root || e === profile || f.ids?.includes(e.id)) && matchesActFilter(e, f),
      ),
    );
    const pending = [];
    for (const e of hits) {
      if (late.has(e.id)) {
        if (!ready.has(e.id)) ready.set(e.id, Date.now() + late.get(e.id));
        if (ready.get(e.id) > Date.now()) {
          pending.push(e);
          continue;
        }
      }
      send(['EVENT', id, e]);
    }
    if (!pending.length) {
      subs.set(id, undefined);
      send(['EOSE', id]);
      return;
    }
    const wait = Math.max(...pending.map((e) => ready.get(e.id))) - Date.now();
    subs.set(
      id,
      setTimeout(() => {
        if (!subs.has(id)) return;
        for (const e of pending) send(['EVENT', id, e]);
        send(['EOSE', id]);
      }, wait),
    );
  });
});

const before = process.env.QUOTE_BASELINE === '1';
const out = process.env.QUOTE_EVIDENCE;
const view = '.view[data-kind="thread"]';
const note = `${view} article[data-note="${root.id}"]`;
const slot = (id) => `${note} [data-ref-slot="${id}"]`;
const shot = async (page, name) => {
  if (out) await page.screenshot({ path: `${out}/${name}.png` });
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let app, browser;
const results = [];
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const relay = 'ws://127.0.0.1:' + server.address().port;
  app = spawn(
    process.execPath,
    [
      'web/scripts/serve.ts',
      '--port=0',
      '--test-relay=' + relay,
      ...(process.env.QUOTE_DIST ? ['--dist=' + process.env.QUOTE_DIST] : []),
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const base = String((await once(app.stdout, 'data'))[0]).trim();
  browser = await chromium.launch({
    args: ['--no-sandbox', '--disable-background-networking'],
    ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
  });
  if (out) await mkdir(out, { recursive: true });
  for (const width of [390, 1440])
    for (const theme of ['light', 'dark']) {
      if (before && theme === 'dark') continue;
      requests = maxIds = 0;
      requested = new Set();
      ready = new Map();
      const name = `${before ? 'baseline' : 'candidate'}-${width}-${theme}`;
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: theme,
        locale: 'en-US',
        serviceWorkers: 'block',
      });
      try {
        await context.route('**/*', (route) =>
          route
            .request()
            .url()
            .startsWith(base + '/')
            ? route.continue()
            : route.abort(),
        );
        await context.addInitScript((url) => {
          if (location.protocol !== 'http:') return;
          localStorage.setItem(
            'lkjstr:relays:',
            JSON.stringify([{ url, read: true, write: false, search: true }]),
          );
          localStorage.setItem('lkjstr:migration', JSON.stringify('owner-audit-1'));
          localStorage.setItem(
            'lkjstr:layout:guest',
            JSON.stringify({ type: 'pane', id: 'g', tabs: ['global'], active: 'global' }),
          );
        }, relay);
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (error) => errors.push(String(error)));
        await page.goto(base + '/n/' + bech32('note', root.id));
        await page.locator(note).waitFor({ timeout: 25000 });
        if (before) await shot(page, `${name}-top`);
        if (!before) {
          await page.waitForFunction(
            ({ note }) => document.querySelectorAll(note + ' [data-ref-slot]').length === 60,
            { note },
            { timeout: 25000 },
          );
          const ids = await page
            .locator(note + ' [data-ref-slot]')
            .evaluateAll((els) => els.map((e) => e.dataset.refSlot));
          assert.deepEqual(
            ids,
            targets.map((e) => e.id),
            'every unique reference has its reading-order slot',
          );
          await page.locator(slot(targets[0].id) + ' .qtext').waitFor({ timeout: 25000 });
          assert(
            await page.locator(slot(targets[59].id) + ' .qloading').count(),
            'last card stays a placeholder offscreen',
          );
          assert(
            !requested.has(targets[59].id),
            'last target has not been requested before scrolling',
          );
          // Leave the thread's initial landing with reader input before positioning the next card.
          await page.locator(view).hover();
          await page.mouse.wheel(0, 1);
          await page.locator(slot(targets[1].id)).scrollIntoViewIfNeeded();
          await shot(page, name + '-late-before');
          // Sit on a following card while the delayed result above it expands.
          const anchorSlot = slot(targets[2].id);
          const anchor = page.locator(anchorSlot);
          await page.waitForFunction(
            (selector) => {
              const element = document.querySelector(selector);
              if (!element) return false;
              const viewport = element.closest('.view');
              viewport.scrollTop +=
                element.getBoundingClientRect().top - viewport.getBoundingClientRect().top + 1;
              return true;
            },
            anchorSlot,
            { timeout: 25000 },
          );
          await page.waitForTimeout(300);
          const top = (await anchor.boundingBox()).y;
          await page
            .locator(slot(targets[1].id) + ' .qtext')
            .waitFor({ timeout: 20000, state: 'attached' });
          await page.waitForTimeout(100);
          const delta = Math.abs((await anchor.boundingBox()).y - top);
          assert(delta <= 3, `late card moved the reading anchor by ${delta}px`);
          await shot(page, name + '-late-after');
          await page.locator(view).evaluate((el) => {
            el.scrollTop = 0;
          });
          await shot(page, name + '-top');
        }
        // Same continuous scroll workload on both builds. Keep counters outside the correctness sweep.
        const startReqs = requests;
        const metrics = await page.locator(view).evaluate(async (el) => {
          const frames = [],
            long = [];
          let peak = 0,
            running = true,
            last = 0,
            tick = 0;
          const observer = new PerformanceObserver((list) =>
            long.push(...list.getEntries().map((e) => e.duration)),
          );
          observer.observe({ type: 'longtask', buffered: false });
          const frame = (now) => {
            if (last) frames.push(now - last);
            last = now;
            if (tick++ % 5 === 0) peak = Math.max(peak, document.getElementsByTagName('*').length);
            if (running) requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
          el.scrollTop = 0;
          for (let n = 0; n < 150; n++) {
            const bottom = el.scrollHeight - el.clientHeight;
            if (el.scrollTop >= bottom - 2) break;
            el.scrollTop += Math.max(100, el.clientHeight / 3);
            await new Promise((resolve) => setTimeout(resolve, 80));
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
          running = false;
          observer.disconnect();
          frames.sort((a, b) => a - b);
          const percentile = (p) =>
            frames[Math.min(frames.length - 1, Math.floor(frames.length * p))];
          return {
            frameP50: percentile(0.5),
            frameP95: percentile(0.95),
            longTaskTotal: long.reduce((a, b) => a + b, 0),
            peakDom: peak,
            samples: frames.length,
          };
        });
        if (before) await shot(page, `${name}-last`);
        results.push({
          name,
          ...metrics,
          scrollRequests: requests - startReqs,
          requests,
          uniqueRequested: requested.size,
          maxIds,
        });
        console.log(JSON.stringify(results.at(-1)));
        if (out)
          await writeFile(
            `${out}/${before ? 'baseline' : 'candidate'}-metrics.json`,
            JSON.stringify(results, null, 2),
          );
        if (!before) {
          // Slow sweep proves every slot settles, including the unavailable ones and q-tag-only tail.
          for (let i = 0; i < 60; i++) {
            const card = page.locator(slot(targets[i].id));
            await page.waitForFunction(
              ({ s }) => {
                const node = document.querySelector(s);
                if (!node) return false;
                const viewport = node.closest('.view');
                const a = node.getBoundingClientRect(),
                  b = viewport.getBoundingClientRect();
                if (a.bottom < b.top || a.top >= b.bottom) viewport.scrollTop += a.top - b.top;
                return true;
              },
              { s: slot(targets[i].id) },
            );
            await page.waitForFunction(
              ({ s }) => {
                const node = document.querySelector(s);
                return node && !node.querySelector('.qloading');
              },
              { s: slot(targets[i].id) },
              { timeout: 25000 },
            );
            const body = await card.innerText();
            if (missing.has(i)) {
              assert.match(body, /not found|unavailable|could not/i);
              if (i === 12) await shot(page, name + '-unavailable');
            } else {
              assert(body.includes(label(i)), `card ${i + 1} not present: ${body}`);
              if (i === 29 || i === 59) await shot(page, name + (i === 29 ? '-middle' : '-last'));
            }
          }
          assert.equal(await page.locator(note + ' [data-ref-slot]').count(), 60);
          assert.equal(await page.locator(note + ' .refmore').count(), 0);
          assert.equal(requested.size, 60);
          assert(maxIds <= 120);
        }
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
      // Retire all connections before the next fresh browser store.
      for (const socket of sockets) socket.terminate();
      await wait(50);
    }
  if (out)
    await writeFile(
      `${out}/${before ? 'baseline' : 'candidate'}-metrics.json`,
      JSON.stringify(results, null, 2),
    );
  console.log('ok quote-cards');
} finally {
  await browser?.close();
  app?.kill();
  for (const socket of sockets) socket.terminate();
  relayServer.close();
  server.close();
}
