import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { schnorr } from '@noble/curves/secp256k1.js';
import { bech32 } from '@scure/base';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { eventDigest } from '../../scripts/nostr/event.mjs';
import { signed } from '../../scripts/nostr/test-fixture.mjs';
import { seedLayouts } from './smoke-seed.mjs';
import { installExtension } from './smoke-visitors.mjs';

const baseline = process.argv.includes('--baseline');
const repo = resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(join(tmpdir(), 'napplet-orch-'));
const now = Math.floor(Date.now() / 1000);
const tag = 'orchestration-live-probe';
const finiteTag = 'orchestration-finite-probe';
const identifier = 'orchestration-fixture';
const html = `<!doctype html><output id="ready">waiting</output><output id="finite">waiting</output><script>
napplet.shell.ready().then(async () => {
  for (let i = 0; i < 2; i++) {
    const sub = napplet.relay.subscribe({kinds:[1], '#t':['${tag}'], limit:20});
    sub.onEvent(() => document.querySelector('#ready').textContent = 'live');
  }
  const rows = await napplet.relay.query({kinds:[1], '#t':['${finiteTag}'], limit:20});
  document.querySelector('#finite').textContent = rows[0]?.event.content ?? 'empty';
});</script>`;
const hash = createHash('sha256').update(html).digest('hex');
const authorKey = Buffer.alloc(32, 2); // Disposable fixture, never used outside loopback.
const pubkey = Buffer.from(schnorr.getPublicKey(authorKey)).toString('hex');
const unsigned = {
  pubkey,
  created_at: now,
  kind: 35129,
  content: 'Orchestration fixture',
  tags: [
    ['d', identifier],
    ['title', 'Orchestration fixture'],
    ['x', hash],
    ['server', 'https://fixture.example'],
  ],
};
const digest = eventDigest(unsigned);
const manifest = {
  ...unsigned,
  id: digest.toString('hex'),
  sig: Buffer.from(schnorr.sign(digest, authorKey)).toString('hex'),
};
const actor = signed('', '', now, { kind: 3, tags: [['p', pubkey]] });
const live = signed('live fixture', '', now - 30, { tags: [['t', tag]] });
const finite = signed('finite fixture', '', now - 30, { tags: [['t', finiteTag]] });
const tlv = (type, bytes) => Buffer.concat([Buffer.from([type, bytes.length]), bytes]);
const ref = bech32.encode(
  'naddr',
  bech32.toWords(
    Buffer.concat([
      tlv(0, Buffer.from(identifier)),
      tlv(2, Buffer.from(pubkey, 'hex')),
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
const category = (f) =>
  f['#t']?.includes(tag)
    ? 'live'
    : f['#t']?.includes(finiteTag)
      ? 'finite'
      : f['#d']?.includes(identifier)
        ? 'manifest'
        : f.kinds?.includes(35129) && f.authors?.includes(pubkey)
          ? 'catalog'
          : undefined;
const wire = [];
const start = performance.now();
const mark = (label) => {
  const counts = Object.fromEntries(
    ['catalog', 'manifest', 'live', 'finite'].map((kind) => [
      kind,
      ['REQ', 'CLOSE'].map(
        (type) => wire.filter((entry) => entry.type === type && entry.kind === kind).length,
      ),
    ]),
  );
  console.log(JSON.stringify({ label, elapsedMs: Math.round(performance.now() - start), counts }));
};
const relay = fakeRelay({
  request(socket, sub, filters) {
    const kinds = filters.map(category);
    if (!kinds.includes('live') && !kinds.includes('catalog')) return false;
    for (const kind of kinds) {
      const event =
        kind === 'live'
          ? live
          : kind === 'catalog' || kind === 'manifest'
            ? manifest
            : kind === 'finite'
              ? finite
              : undefined;
      if (event) socket.send(JSON.stringify(['EVENT', sub, event]));
    }
    // Hold the relevant subscription open to observe owner-driven CLOSE rather than EOSE cleanup.
    return true;
  },
});
for (const event of [manifest, actor, live, finite]) relay.add(event);
const http = createServer((_req, res) => res.writeHead(404).end());
const sockets = new WebSocketServer({ server: http });
sockets.on('connection', (socket) => {
  const outstanding = new Map();
  socket.on('message', (raw) => {
    const [type, id, ...filters] = JSON.parse(String(raw));
    if (type === 'REQ') {
      const kinds = [...new Set(filters.map(category).filter(Boolean))];
      outstanding.set(id, kinds);
      for (const kind of kinds)
        wire.push({ type, kind, at: Math.round(performance.now() - start) });
    } else if (type === 'CLOSE') {
      for (const kind of outstanding.get(id) ?? [])
        wire.push({ type, kind, at: Math.round(performance.now() - start) });
      outstanding.delete(id);
    }
  });
  relay.route({
    send: (value) => socket.send(value),
    onMessage: (fn) => socket.on('message', fn),
    onClose: (fn) => socket.on('close', fn),
  });
});
const active = (kind) => relay.activeFilters().filter((f) => category(f) === kind).length;
const wait = async (condition, label) => {
  for (let i = 0; i < 200; i++) {
    if (condition()) return;
    await delay(50);
  }
  throw Error(`Timed out: ${label}`);
};
let browser, server;
try {
  cpSync(process.env.LKJSTR_SMOKE_DIST ?? join(repo, 'dist'), temp, { recursive: true });
  writeFileSync(join(temp, 'fixture.html'), html);
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const relayUrl = `ws://127.0.0.1:${http.address().port}`;
  const hook = `const nativeFetch = self.fetch.bind(self); self.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input, location);
    if (url.pathname === '/${hash}') return nativeFetch(new Request(location.origin + '/fixture.html', input));
    if (url.origin !== location.origin) return Promise.reject(new Error('Public fetch blocked'));
    return nativeFetch(input, init);
  }; const NativeSocket = self.WebSocket; self.WebSocket = class extends NativeSocket {
    constructor(url, protocols) { if (new URL(url).origin !== '${relayUrl}') throw Error('Public relay blocked'); super(url, protocols); }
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
  const base = String(printed).trim();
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
  await installExtension(ctx, relayUrl, actor.pubkey, []);
  await ctx.route('**/*', (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
  );
  const page = await ctx.newPage();
  await page.goto(base);
  await page.locator('.acct.out').click();
  await page.locator('.view[data-kind="account"]:visible [data-f="extension"]').click();
  await page.locator('.acct:not(.out)').waitFor();
  const tile = page.locator('.pane.cur');
  const ordinary = await tile.locator('.tab.active').getAttribute('data-view');
  const tab = (id) => tile.locator(`.tab[data-view="${id}"]`);
  const list = async () => {
    await tile.getByTitle('Tile menu', { exact: true }).click();
    await page
      .locator('.menu')
      .getByRole('menuitem', { name: /^New tab/ })
      .click();
    await tile
      .locator('.launcher:visible')
      .getByRole('button', { name: /^Napplets/ })
      .click();
    return tile.locator('.napplets-home:visible');
  };
  const visibility = (hidden) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (value ? 'hidden' : 'visible'),
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  const launcher = await list();
  // A napplet in the catalog is a post with its title and an Open napplet button (napplet-post.ts).
  await launcher
    .locator('.note', { hasText: 'Orchestration fixture' })
    .getByRole('button', { name: 'Open napplet' })
    .waitFor();
  await wait(() => active('catalog') > 0, 'catalog request');
  mark('catalog visible');
  await visibility(true);
  await delay(900);
  mark('catalog page hidden');
  console.log('catalog active hidden', active('catalog'));
  if (!baseline) assert.equal(active('catalog'), 0);
  await visibility(false);
  await wait(() => active('catalog') > 0, 'catalog resume');
  mark('catalog resumed');
  const ids = [];
  for (let i = 0; i < 3; i++) {
    await tile.getByTitle('Tile menu', { exact: true }).click();
    await page
      .locator('.menu')
      .getByRole('menuitem', { name: /^New tab/ })
      .click();
    // The New tab hides the running napplet: its live read closes before the napplet is shown again. Without this
    // wait a fast reopen can keep the open REQ, and the count below would depend on timing.
    if (i)
      await wait(() => active('live') === 0, `live close when New tab ${i + 1} hides the napplet`);
    await pasteNapplet(tile, ref);
    const child = tile
      .frameLocator('iframe.napplet-frame:visible')
      .frameLocator('iframe[sandbox="allow-scripts"]');
    await child.getByText('live', { exact: true }).waitFor({ timeout: 18000 });
    await child.getByText('finite fixture', { exact: true }).waitFor({ timeout: 10000 });
    ids.push(await tile.locator('.tab.active').getAttribute('data-view'));
    // Opening a running napplet again brings its one tab forward (open-tab.ts, sameNapplet); the New tab it was
    // opened from hid it first, so each open shows it again and reads anew.
    const views = await tile.locator('.tab').evaluateAll((els) => els.map((el) => el.dataset.view));
    assert.equal(
      views.filter((v) => /^napplet(?:$|[^s])/.test(v)).length,
      1,
      `one napplet tab: ${views}`,
    );
    await wait(() => active('live') > 0, 'live request');
    assert.equal(active('live'), 1, 'two identical live wants share one relay filter');
    mark(`napplet ${i + 1} visible`);
  }
  await tab(ordinary).click();
  await wait(() => active('live') === 0, 'live close on hide');
  mark('all hidden');
  assert.equal(new Set(ids).size, 1, 'the same napplet keeps one tab');
  assert.equal(active('live'), 0);
  await tab(ids[0]).click();
  await wait(() => active('live') === 1, 'live resume');
  mark('first resumed');
  const beforeClose = wire.filter(({ type, kind }) => type === 'CLOSE' && kind === 'live').length;
  await tab(ids[0]).click({ button: 'middle' });
  assert.equal(await tab(ids[0]).count(), 0);
  await wait(() => active('live') === 0, 'live close after tab close');
  assert.ok(
    wire.filter(({ type, kind }) => type === 'CLOSE' && kind === 'live').length > beforeClose,
  );
  assert.equal(
    wire.filter(({ type, kind }) => type === 'REQ' && kind === 'live').length,
    4,
    'two identical live wants per show coalesce into one REQ: three shows and one resume',
  );
  mark('last napplet closed');
  console.log('wire', JSON.stringify(wire));
} finally {
  await browser?.close();
  if (server) {
    server.kill();
    await once(server, 'exit');
  }
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  http.close();
  rmSync(temp, { recursive: true, force: true });
}
