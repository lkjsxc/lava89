// Answering a zap (owner Post 418302): real Worker, signed events, a loopback relay and wallet server. No public relay
// and no payment. Run it with `sh scripts/check-zap-acts.sh`.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { extname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { matchesActFilter } from '../../scripts/engine-acts-relay.mjs';
import { installExtension } from './smoke-visitors.mjs';

const dist = resolve(process.env.ZAP_ACTS_DIST ?? 'dist');
const tls = process.env.ZAP_ACTS_TLS;
const shots = process.env.ZAP_ACTS_SHOTS;
const providerOrigin = 'https://zap.fixture.invalid';
const READER = 2;
const ZAPPER = 3;
const now = Math.floor(Date.now() / 1000);
const pub = (seed) => Buffer.from(schnorr.getPublicKey(Buffer.alloc(32, seed))).toString('hex');
function sign(seed, { kind, content, tags, created_at }) {
  const pubkey = pub(seed);
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), Buffer.alloc(32, seed))).toString(
    'hex',
  );
  return { id, pubkey, created_at, kind, tags, content, sig };
}
const make = (seed, kind, content, tags, age = 30) =>
  sign(seed, { kind, content, tags, created_at: now - age });

const seen = { requests: [], provider: [] };
const native = spawn(
  resolve(process.env.CARGO_TARGET_DIR ?? 'target', 'debug/examples/zap-fixtures'),
);
const lines = createInterface({ input: native.stdout })[Symbol.asyncIterator]();
async function next() {
  const item = await lines.next();
  assert(!item.done, 'native invoice fixture closed');
  return JSON.parse(item.value);
}
const seed = await next();
const note = make(READER, 1, 'A note worth a zap', [], 90);
const catalog = [
  note,
  make(READER, 0, JSON.stringify({ name: 'Reader', lud16: 'receiver@zap.fixture.invalid' }), []),
  make(ZAPPER, 0, JSON.stringify({ name: 'Zapper', lud16: 'zapper@zap.fixture.invalid' }), []),
  make(READER, 3, '', [['p', pub(ZAPPER)]]),
];

const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
};
const app = createServer((req, res) => {
  const file = resolve(dist, `.${new URL(req.url, 'http://fixture.invalid').pathname}`);
  const path = file.startsWith(`${dist}/`) && existsSync(file) ? file : resolve(dist, 'index.html');
  const type = mime[extname(path)];
  if (!type) return res.writeHead(204).end();
  res.setHeader('Content-Type', type);
  return res.end(readFileSync(path));
});
const listen = async (server) => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
};
const base = `http://127.0.0.1:${await listen(app)}`;
const relayUrl = base.replace('http:', 'ws:');
const provider = createHttps(
  { key: readFileSync(`${tls}/key.pem`), cert: readFileSync(`${tls}/cert.pem`) },
  (req, res) => {
    seen.provider.push(req.url);
    const name = /^\/\.well-known\/lnurlp\/(\w+)$/.exec(req.url)?.[1];
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');
    if (!name) return res.writeHead(404).end();
    res.end(
      JSON.stringify({
        tag: 'payRequest',
        allowsNostr: true,
        nostrPubkey: seed.provider,
        callback: `${providerOrigin}/callback`,
        minSendable: 1000,
        maxSendable: 1000000,
        metadata: JSON.stringify([
          ['text/plain', 'Fixture'],
          ['text/identifier', `${name}@zap.fixture.invalid`],
        ]),
      }),
    );
  },
);
const tlsPort = await listen(provider);

async function zap(words, extra, preimageByte) {
  const tags = [
    ['e', note.id],
    ['p', note.pubkey],
    ['amount', '21000'],
    ['relays', relayUrl],
  ];
  const request = make(ZAPPER, 9734, words, [...tags, ...extra], 10 + preimageByte);
  const at = request.created_at;
  native.stdin.write(
    `${JSON.stringify({ op: 'invoice', request: JSON.stringify(request), at, preimageByte })}\n`,
  );
  const { fixtureReceipt } = await next();
  catalog.push(fixtureReceipt);
  return fixtureReceipt;
}
const named = await zap('Lovely words', [], 1);
const anonymous = await zap('From nobody', [['anon', '']], 2);

const published = [];
const waiting = new Set();
const sockets = new WebSocketServer({ server: app });
const subscriptions = new Map();
const send = (socket, data) => socket.readyState === 1 && socket.send(JSON.stringify(data));
sockets.on('connection', (socket) => {
  const subs = new Map();
  subscriptions.set(socket, subs);
  socket.on('close', () => subscriptions.delete(socket));
  socket.on('message', (raw) => {
    const [command, id, ...filters] = JSON.parse(String(raw));
    if (command === 'CLOSE') return void subs.delete(id);
    if (command === 'EVENT') {
      send(socket, ['OK', id.id, true, '']);
      if (catalog.some((e) => e.id === id.id)) return;
      catalog.push(id);
      published.push(id);
      for (const [peer, open] of subscriptions)
        for (const [sub, wanted] of open)
          if (wanted.some((f) => matchesActFilter(id, f))) send(peer, ['EVENT', sub, id]);
      for (const wake of waiting) wake();
      return;
    }
    if (command !== 'REQ') return;
    seen.requests.push(JSON.stringify(filters));
    subs.set(id, filters);
    for (const e of catalog)
      if (filters.some((f) => matchesActFilter(e, f))) send(socket, ['EVENT', id, e]);
    send(socket, ['EOSE', id]);
  });
});
/** The one event of this kind the relay has received. */
async function arrived(kind) {
  const found = () => published.find((e) => e.kind === kind);
  if (!found())
    await new Promise((done, fail) => {
      const timer = setTimeout(() => {
        waiting.delete(wake);
        fail(new Error(`no kind ${kind}; got ${JSON.stringify(published)}`));
      }, 30000);
      const wake = () => {
        if (!found()) return;
        clearTimeout(timer);
        waiting.delete(wake);
        done();
      };
      waiting.add(wake);
    });
  return found();
}
const tagsOf = (event, names) => event.tags.filter((t) => names.includes(t[0]));
const values = (event, name) => tagsOf(event, [name]).map((t) => t[1]);

async function scenario(browser, width, height, theme) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: theme,
    locale: 'en-US',
    serviceWorkers: 'block',
    hasTouch: width < 600,
    ignoreHTTPSErrors: true,
  });
  try {
    await context.routeWebSocket('**/*', (s) =>
      s.url().startsWith(relayUrl) ? s.connectToServer() : s.close(),
    );
    await context.route('**/*', (r) => {
      const { origin } = new URL(r.request().url());
      return origin === base || origin === providerOrigin ? r.continue() : r.abort();
    });
    const errors = [];
    await installExtension(context, relayUrl, pub(READER), errors);
    await context.exposeFunction('fixtureSign', (event) => sign(READER, event));
    await context.addInitScript((look) => {
      if (location.protocol !== 'http:') return;
      const pane = (id, tabs, active) => JSON.stringify({ type: 'pane', id, tabs, active });
      localStorage.setItem('lkjstr:migration', JSON.stringify('owner-audit-1'));
      localStorage.setItem(
        'lkjstr:settings',
        JSON.stringify({ theme: look, language: 'en', relaySync: false }),
      );
      localStorage.setItem(
        'lkjstr:layout:main',
        pane('main', ['notifications', 'zaps', 'home'], 'notifications'),
      );
      localStorage.setItem('lkjstr:layout:guest', pane('guest', ['global'], 'global'));
      window.SharedWorker = undefined;
    }, theme);
    const page = await context.newPage();
    page.setDefaultTimeout(Number(process.env.ZAP_ACTS_TIMEOUT ?? 30000));
    await page.goto(base);
    await page.locator('.acct.out').click();
    await page.locator('.view[data-kind="login"]:visible [data-f="extension"]').click();
    await page.locator('.acct:not(.out)').waitFor();
    await page.locator('.tab[data-view^="notifications"]').first().click();
    const shot = async (name) => {
      if (shots) await page.screenshot({ path: `${shots}/${name}-${width}-${theme}.png` });
    };
    const row = page
      .locator('.view[data-kind="notifications"]:visible .notif[data-type="zap"]')
      .filter({ hasText: 'Zapper' });
    await row.waitFor();
    const kinds = (el) =>
      el
        .locator('.nfaces .actx-btn, .zfoot .actx-btn')
        .evaluateAll((all) =>
          all.map((b) => /actx-(reply|react|pick|repost|more)/.exec(b.className)[1]),
        );
    assert.deepEqual(await kinds(row), ['react', 'pick', 'reply', 'more']);

    // React: the reaction names the receipt and tells the zapper, and the row keeps its place.
    // The zap is listed before its note is here; the card comes in under it, so measure the settled row.
    await row.locator('.nsrc').filter({ hasText: 'A note worth a zap' }).waitFor();
    const box = await row.boundingBox();
    if (width < 460) {
      // A narrow row folds the heart into ⋯ until it is on.
      await row.locator('.actx-more').click();
      await page
        .locator('.menu:visible')
        .getByRole('menuitem', { name: /^React to/ })
        .click();
    } else await row.locator('.actx-react').click();
    await row.locator('.actx-react.on').waitFor();
    const reaction = await arrived(7);
    assert.deepEqual(values(reaction, 'e'), [named.id]);
    assert.deepEqual(values(reaction, 'p'), [pub(ZAPPER)]);
    assert.deepEqual(values(reaction, 'k'), ['9735']);
    await row.locator('.actx-react.on').waitFor();
    // A redraw may swap the node between finding and measuring it: null is not a position, so measure again.
    let after = null;
    for (let i = 0; i < 20 && !after; i++) after = await row.boundingBox();
    assert.deepEqual(after, box, 'the row moved when the reaction was sent');
    await shot('notification');

    // ⋯: what else is offered, and no repost, quote or raw id.
    await row.locator('.actx-more').click();
    const menu = page.locator('.menu:visible');
    const items = (await menu.getByRole('menuitem').allTextContents()).map((s) => s.trim());
    for (const item of ['Open this zap', 'Zap Zapper', 'Copy link', 'Mute Zapper'])
      assert(items.includes(item), `${item} is missing: ${items}`);
    assert(!items.some((s) => /repost|quote|\bid\b|json/i.test(s)), String(items));
    await page.keyboard.press('Escape');

    // Reply: a NIP-22 comment under the zap, in the zapped note's conversation, to the zapper.
    await row.locator('.actx-reply').click();
    const thread = page.locator('.view[data-kind="thread"]:visible');
    await thread.locator('.act-words').filter({ hasText: 'Lovely words' }).first().waitFor();
    const field = thread.locator('.tsay textarea');
    await field.fill(`Thank you ${width}`);
    await thread.getByRole('button', { name: 'Reply', exact: true }).last().click();
    const reply = await arrived(1111);
    assert.equal(reply.content, `Thank you ${width}`);
    assert.deepEqual(values(reply, 'E'), [note.id]);
    assert.deepEqual(values(reply, 'K'), ['1']);
    assert.deepEqual(values(reply, 'P'), [pub(READER)]);
    assert.deepEqual(values(reply, 'e'), [named.id]);
    assert.equal(tagsOf(reply, ['e'])[0][3], seed.provider, 'the receipt signer');
    assert.deepEqual(values(reply, 'k'), ['9735']);
    assert.deepEqual(values(reply, 'p'), [pub(ZAPPER)]);
    await thread
      .locator('.note')
      .filter({ hasText: `Thank you ${width}` })
      .first()
      .waitFor();
    await shot('thread');

    // Home lists the reply as it lists any other, with the zap it answers above it (owner Post 433960).
    await page.locator('.tab[data-view^="home"]').first().click();
    const listed = page
      .locator('.view[data-kind="home"]:visible .note')
      .filter({ hasText: `Thank you ${width}` });
    await listed.first().waitFor();
    await listed.filter({ hasText: 'Lovely words' }).first().waitFor();
    await shot('home');

    // Zaps tab: the same four on a named zap, none on an anonymous one.
    await page.locator('.tab[data-view^="zaps"]').first().click();
    const flow = page.locator('.view[data-kind="zaps"]:visible .zflow');
    const words = flow.filter({ hasText: 'Lovely words' });
    await words.waitFor();
    assert.deepEqual(await kinds(words), ['react', 'pick', 'reply', 'more']);
    assert.deepEqual(await kinds(flow.filter({ hasText: 'From nobody' })), []);
    assert(await words.locator('.actx-react.on').count(), 'the reaction shows here too');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    await shot('zaps');
    assert.equal(published.filter((e) => [7, 1111].includes(e.kind)).length, 2);
    assert.deepEqual(errors, []);
    console.log('ok zap acts', width, theme);
  } catch (error) {
    // What the page, the relay and the wallet server saw, for the reader of the log.
    const page = context.pages()[0];
    if (shots) await page?.screenshot({ path: `${shots}/failed-${width}.png` });
    console.error(await page?.locator('body').innerText(), JSON.stringify(seen, null, 1));
    throw error;
  } finally {
    await context.close();
  }
}

let browser;
try {
  if (shots) mkdirSync(shots, { recursive: true });
  assert(anonymous.id);
  browser = await chromium.launch({
    executablePath: process.env.LKJSTR_CHROME || undefined,
    args: [
      '--no-sandbox',
      '--disable-background-networking',
      '--no-proxy-server',
      `--host-resolver-rules=MAP zap.fixture.invalid 127.0.0.1:${tlsPort}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
    ],
  });
  // One size per process, each with its own relay, so both can run at once.
  if (process.argv[2] === 'phone') await scenario(browser, 390, 844, 'light');
  else await scenario(browser, 1440, 900, 'dark');
} finally {
  await browser?.close();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  app.close();
  provider.close();
  native.stdin.end();
  native.kill();
}
