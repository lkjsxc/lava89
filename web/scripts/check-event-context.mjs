// Production WASM + UI, signed disposable events; CSP admits only this relay.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import { schnorr } from '../../node_modules/@noble/curves/secp256k1.js';
import { WebSocketServer } from '../../node_modules/ws/wrapper.mjs';
import { matchesActFilter } from '../../scripts/engine-acts-relay.mjs';
import { bech32, installExtension } from './smoke-visitors.mjs';

const now = Math.floor(Date.now() / 1000) - 100;
function sign(seed, template) {
  const secret = Buffer.alloc(32, seed);
  const pubkey = Buffer.from(schnorr.getPublicKey(secret)).toString('hex');
  const { created_at, kind, tags, content } = template;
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
const make = (seed, kind, content, tags = [], offset = 0) =>
  sign(seed, { created_at: now + offset, kind, tags, content });
const terminal = make(3, 1, 'Exact terminal note', [], 1);
const reaction = make(
  2,
  7,
  '⭐',
  [
    ['e', terminal.id],
    ['p', terminal.pubkey],
    ['k', '1'],
  ],
  2,
);
const generic = make(
  4,
  16,
  JSON.stringify(reaction),
  [
    ['e', reaction.id],
    ['p', reaction.pubkey],
    ['k', '7'],
  ],
  3,
);
// A legacy kind 6 pointing to an act is deliberately not accepted as nested JSON;
// the verified target itself is served independently by the relay.
const legacy = make(
  5,
  6,
  '',
  [
    ['e', reaction.id],
    ['p', reaction.pubkey],
  ],
  4,
);
const nestedRepost = make(
  6,
  16,
  '',
  [
    ['e', generic.id],
    ['p', generic.pubkey],
    ['k', '16'],
  ],
  5,
);
const toRepost = make(
  7,
  7,
  '🔥',
  [
    ['e', generic.id],
    ['p', generic.pubkey],
    ['k', '16'],
  ],
  6,
);
const present = make(2, 1, 'Parent already on relay', [], 7);
const late = make(2, 1, 'Parent arriving late', [], 8);
const missing = make(2, 1, 'Missing parent fixture', [], 9);
const article = make(
  2,
  30023,
  'Article body',
  [
    ['d', 'context'],
    ['title', 'Article parent title'],
  ],
  10,
);
const ownRepost = make(
  2,
  16,
  JSON.stringify(terminal),
  [
    ['e', terminal.id],
    ['p', terminal.pubkey],
    ['k', '1'],
  ],
  11,
);
const reply = (parent, label, offset) =>
  make(
    8,
    1,
    label,
    [
      ['e', parent.id, '', 'reply'],
      ['p', parent.pubkey],
    ],
    offset,
  );
const children = [
  reply(present, 'Present reply', 20),
  reply(late, 'Late reply', 21),
  reply(missing, 'Missing reply', 22),
  reply(reaction, 'Reaction parent reply', 23),
  reply(article, 'Article parent reply', 24),
  reply(ownRepost, 'Repost parent reply', 25),
];
const profiles = [2, 3, 4, 5, 6, 7, 8].map((seed) =>
  make(seed, 0, JSON.stringify({ name: 'Fixture ' + seed })),
);
const catalog = [
  terminal,
  reaction,
  generic,
  legacy,
  nestedRepost,
  toRepost,
  present,
  article,
  ownRepost,
  ...children,
  ...profiles,
];
const active = new Map(),
  publications = [],
  errors = [];
const delayed = new Set();
const server = createServer((_, res) =>
  res.end(JSON.stringify({ limitation: { max_limit: 200 } })),
);
const relayServer = new WebSocketServer({ server });
relayServer.on('connection', (socket) => {
  const subs = new Map();
  active.set(socket, subs);
  socket.on('close', () => active.delete(socket));
  socket.on('message', (raw) => {
    const [type, value, ...filters] = JSON.parse(String(raw));
    const send = (data) => socket.readyState === 1 && socket.send(JSON.stringify(data));
    if (type === 'CLOSE') {
      subs.delete(value);
      return;
    }
    if (type === 'REQ') {
      if (subs.size > 100) throw Error('fixture request bound');
      subs.set(value, filters);
      for (const f of filters)
        for (const e of catalog
          .filter((e) => matchesActFilter(e, f))
          .slice(0, Math.min(f.limit ?? 200, 200)))
          send(['EVENT', value, e]);
      if (filters.some((f) => f.ids?.includes(late.id))) {
        // Hold the first direct ID response briefly, independently of UI timing.
        const timer = setTimeout(() => {
          delayed.delete(timer);
          if (subs.has(value)) {
            send(['EVENT', value, late]);
            send(['EOSE', value]);
          }
        }, 1800);
        delayed.add(timer);
      } else send(['EOSE', value]);
    } else if (type === 'EVENT') {
      const e = value;
      const digest = createHash('sha256')
        .update(JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content]))
        .digest('hex');
      assert.equal(e.id, digest);
      assert(
        schnorr.verify(
          Buffer.from(e.sig, 'hex'),
          Buffer.from(e.id, 'hex'),
          Buffer.from(e.pubkey, 'hex'),
        ),
      );
      if (!publications.some((x) => x.id === e.id)) publications.push(e);
      send(['OK', e.id, true, '']);
    }
  });
});

const before = process.env.EVENT_CONTEXT_BEFORE === '1';
const shots = process.env.EVENT_CONTEXT_SHOTS;
let browser, app;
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
      ...(process.env.EVENT_CONTEXT_DIST ? ['--dist=' + process.env.EVENT_CONTEXT_DIST] : []),
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const base = String((await once(app.stdout, 'data'))[0]).trim();
  browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-background-networking'],
    ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
  });
  if (shots) await mkdir(shots, { recursive: true });
  for (const width of [390, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      locale: 'en-US',
      colorScheme: 'light',
      serviceWorkers: 'block',
    });
    await context.route('**/*', (route) =>
      route
        .request()
        .url()
        .startsWith(base + '/')
        ? route.continue()
        : route.abort(),
    );
    await context.exposeFunction('fixtureSign', (template) => sign(2, template));
    await installExtension(context, relay, reaction.pubkey, errors);
    await context.addInitScript(() => {
      if (location.protocol !== 'http:') return;
      const put = (key, val) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(val));
      };
      const tile = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
      put('lkjstr:migration', 'owner-audit-1');
      put('lkjstr:layout:guest', tile('g', ['global']));
      put('lkjstr:layout:main', tile('main', ['notifications', 'global']));
    });
    const page = await context.newPage();
    await page.goto(base);
    await page.locator('.acct.out').click();
    await page.locator('.view[data-kind="account"]:visible [data-f="extension"]').click();
    const news = page.locator('.view[data-kind="notifications"]:visible');
    if (!(await news.isVisible())) {
      const tab = page.locator('.tab[data-view="notifications"]').first();
      await tab.waitFor({ timeout: 20000 });
      await tab.click();
    }
    await news.waitFor({ timeout: 20000 });
    const child = (id) => news.locator(`article[data-note="${id}"]`);
    await child(children[0].id).waitFor({ timeout: 25000 });
    await child(children[1].id).waitFor({ timeout: 25000 });
    await child(children[2].id).waitFor({ timeout: 25000 });
    if (!before) {
      await child(children[0].id)
        .locator(`[data-parent="${present.id}"][data-state="ok"]`)
        .waitFor({ timeout: 20000 });
      await child(children[1].id)
        .locator(`[data-parent="${late.id}"][data-state="ok"]`)
        .waitFor({ timeout: 20000 });
      await child(children[2].id)
        .locator(`[data-parent="${missing.id}"][data-state="missing"]`)
        .waitFor({ timeout: 20000 });
      assert((await child(children[3].id).innerText()).includes('⭐'));
      assert((await child(children[4].id).innerText()).includes('Article parent title'));
      await child(children[5].id)
        .locator(`[data-parent="${ownRepost.id}"][data-state="ok"]`)
        .waitFor({ timeout: 20000 });
      await child(children[5].id)
        .locator(`[data-context-id="${terminal.id}"][data-context-state="cut"]`)
        .waitFor({ timeout: 20000 });
      const cut = child(children[3].id).locator(
        `[data-context-id="${terminal.id}"][data-context-state="cut"]`,
      );
      await cut.waitFor();
    }
    if (shots)
      await page.screenshot({
        path: `${shots}/${before ? 'before' : 'after'}-notifications-${width}.png`,
      });
    for (const [event, direct] of [
      [legacy, reaction],
      [nestedRepost, generic],
      [toRepost, generic],
    ]) {
      await page.goto(`${base}/n/${bech32('note', event.id)}`);
      const act = page.locator(
        `.view[data-kind="thread"]:visible article[data-note="${event.id}"]`,
      );
      await act.waitFor({ timeout: 25000 });
      if (!before) {
        await act
          .locator(`[data-context-id="${direct.id}"][data-context-state="ok"]`)
          .waitFor({ timeout: 20000 });
      }
      console.log(
        'direct act',
        width,
        event.kind,
        event.id,
        'target',
        direct.id,
        'rendered',
        (await act.innerText()).replace(/\s+/g, ' ').slice(0, 240),
      );
    }
    // Navigate to an actual act by its immutable public ID.
    await page.goto(base + '/n/' + bech32('note', generic.id));
    const focus = page.locator(
      `.view[data-kind="thread"]:visible article[data-note="${generic.id}"]`,
    );
    await focus.waitFor({ timeout: 25000 });
    if (!before) {
      const target = focus.locator(`[data-context-id="${reaction.id}"][data-context-state="ok"]`);
      await target.waitFor({ timeout: 20000 });
      await target.locator(`[data-context-id="${terminal.id}"]`).waitFor({ timeout: 20000 });
      const button = target.locator(`button[data-act="${reaction.id}"].actx-react`);
      // Inspect all exact controls; send through one real press if enabled.
      const ids = await target
        .locator('button[data-act]')
        .evaluateAll((nodes) => nodes.map((n) => n.dataset.act));
      assert(ids.length >= 3 && ids.every((id) => id === reaction.id));
      const heart = (await button.count())
        ? button
        : target.locator(`button[data-act="${reaction.id}"]`).first();
      await heart.click();
      await page.waitForFunction(() => document.querySelector('.toast'), null, { timeout: 3000 });
      const start = Date.now();
      while (
        !publications.some(
          (e) => e.kind === 7 && e.tags.some((t) => t[0] === 'e' && t[1] === reaction.id),
        ) &&
        Date.now() - start < 15000
      )
        await new Promise((resolve) => setTimeout(resolve, 100));
      assert(
        publications.some(
          (e) => e.kind === 7 && e.tags.some((t) => t[0] === 'e' && t[1] === reaction.id),
        ),
        'exact act publication',
      );
    }
    if (shots)
      await page.screenshot({
        path: `${shots}/${before ? 'before' : 'after'}-repost-${width}.png`,
      });
    await context.close();
    console.log('ok event context browser', width, before ? 'before' : 'after');
  }
  assert.deepEqual(errors, []);
} finally {
  for (const timer of delayed) clearTimeout(timer);
  await browser?.close();
  app?.kill();
  if (app && app.exitCode === null) await once(app, 'exit');
  for (const socket of active.keys()) socket.terminate();
  await new Promise((resolve) => relayServer.close(resolve));
  await new Promise((resolve) => server.close(resolve));
}
