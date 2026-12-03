// A real-engine browser fixture. All keys are disposable; both relays and artifact hosting are loopback.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';
import { installExtension } from './smoke-visitors.mjs';

const repository = resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'napplet-react-'));
const shots = process.env.NAPPLET_REACT_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const artifact = '<!doctype html><body>Reaction fixture</body>';
const digest = createHash('sha256').update(artifact).digest('hex');
const pubkey = (key) => Buffer.from(schnorr.getPublicKey(key)).toString('hex');
function sign(key, event) {
  const { kind, tags, content, created_at } = event;
  const pub = pubkey(key);
  const id = createHash('sha256')
    .update(JSON.stringify([0, pub, created_at, kind, tags, content]))
    .digest('hex');
  return {
    id,
    pubkey: pub,
    kind,
    tags,
    content,
    created_at,
    sig: Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex'),
  };
}
const errors = [];
const relays = [0, 1].map(() =>
  fakeRelay({
    publish(socket, event, add) {
      add(event);
      for (const relay of relays) relay.add(event);
      socket.send(JSON.stringify(['OK', event.id, true, '']));
      return true;
    },
  }),
);
const http = createServer((_, response) => {
  response.setHeader('Content-Type', 'application/nostr+json');
  response.end(JSON.stringify({ limitation: { max_limit: 200 } }));
});
const ws = new WebSocketServer({ server: http });
ws.on('connection', (socket, req) =>
  relays[req.url === '/second' ? 1 : 0].route({
    send: (value) => socket.send(value),
    onMessage: (listen) => socket.on('message', listen),
    onClose: (listen) => socket.on('close', listen),
  }),
);
let browser, server;
const shot = async (page, name) => {
  if (shots) await page.screenshot({ path: join(shots, name + '.png') });
};
const events = () => [
  ...new Map(relays.flatMap((r) => r.published).map((e) => [e.id, e])).values(),
];
async function eventually(probe, name, ms = 30_000) {
  const deadline = Date.now() + ms;
  do {
    const result = await probe();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error('Timed out: ' + name);
}

try {
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const relayUrl = 'ws://127.0.0.1:' + http.address().port;
  cpSync(resolve(repository, 'dist'), temp, { recursive: true });
  writeFileSync(join(temp, 'fixture-' + digest + '.txt'), artifact);
  const hook = `const artifactFetch = self.fetch.bind(self); self.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input, location);
    if (url.pathname === '/${digest}') return artifactFetch(new Request(location.origin + '/fixture-${digest}.txt', input));
    return artifactFetch(input, init);
  };
  const FixtureSocket = WebSocket;
  self.WebSocket = class extends FixtureSocket {
    constructor(url, protocols) {
      if (new URL(url).origin !== '${relayUrl}') throw new Error('Public relay blocked');
      super(url, protocols);
    }
  };`;
  for (const name of readdirSync(temp).filter((name) =>
    /^engine-(shared|worker)-[a-f0-9]{16}\.js$/.test(name),
  )) {
    const file = join(temp, name);
    const source = readFileSync(file, 'utf8');
    rmSync(file);
    writeFileSync(file, hook + '\n' + source);
  }
  server = spawn(
    process.execPath,
    ['scripts/serve.ts', '--dist=' + temp, '--port=0', '--test-relay=' + relayUrl],
    { cwd: join(repository, 'web') },
  );
  const [printed] = await once(server.stdout, 'data');
  const base = String(printed).trim();
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: ['--no-sandbox', '--disable-background-networking', '--ignore-certificate-errors'],
  });
  async function context(width, key, theme = 'light') {
    const ctx = await browser.newContext({
      viewport: { width, height: width < 500 ? 844 : 900 },
      locale: 'en-US',
      colorScheme: theme,
      serviceWorkers: 'block',
    });
    await ctx.addInitScript(
      ({ relayUrl, pubkey }) => {
        if (location.protocol !== 'http:') return;
        Object.defineProperty(globalThis, 'SharedWorker', { value: undefined });
        const relays = [relayUrl, relayUrl + '/second'].map((url) => ({
          url,
          read: true,
          write: true,
          search: true,
        }));
        for (const id of ['', pubkey])
          if (!localStorage.getItem('lkjstr:relays:' + id))
            localStorage.setItem('lkjstr:relays:' + id, JSON.stringify(relays));
        const tile = { type: 'pane', id: 'g', tabs: ['global'], active: 'global' };
        for (const id of ['guest', 'main'])
          if (!localStorage.getItem('lkjstr:layout:' + id))
            localStorage.setItem('lkjstr:layout:' + id, JSON.stringify(tile));
        if (!localStorage.getItem('lkjstr:migration'))
          localStorage.setItem('lkjstr:migration', JSON.stringify('owner-audit-1'));
      },
      { relayUrl, pubkey: key ? pubkey(key) : '' },
    );
    if (key) {
      await ctx.exposeFunction('fixtureSign', (event) => sign(key, event));
      await installExtension(ctx, relayUrl, pubkey(key), errors);
    }
    await ctx.route('**/*', (route) => {
      const url = new URL(route.request().url());
      return url.origin === base || url.host === new URL(relayUrl).host
        ? route.continue()
        : route.abort();
    });
    return ctx;
  }
  const home = (page) => page.locator('.napplets-home:visible');
  async function openHome(page) {
    if (await home(page).count()) return;
    const existing = page.locator('.tab').filter({ hasText: /^Napplets$/ });
    if (await existing.count()) {
      await existing.first().click();
    } else {
      await page
        .locator('.bar')
        .getByTitle(/^New tab/)
        .first()
        .click();
      await page
        .locator('.launcher:visible')
        .getByRole('button', { name: /^Napplets/ })
        .first()
        .click();
    }
    await home(page).waitFor();
  }
  async function signIn(page) {
    await page.goto(base);
    await page.locator('.acct.out').click();
    await page.locator('.view[data-kind="account"]:visible [data-f="extension"]').click();
    await page.locator('.acct:not(.out)').waitFor();
  }
  const card = (page, name) =>
    home(page)
      .locator('.napplet-card')
      .filter({ has: page.getByRole('button', { name: new RegExp('^' + name) }) });
  const quick = (page, name) => card(page, name).locator('.napplet-quick');
  async function pressed(page, name, on) {
    await eventually(
      async () =>
        (await quick(page, name)
          .getAttribute('aria-pressed', { timeout: 1500 })
          .catch(() => null)) === String(on),
      name + ' pressed=' + on,
    );
  }
  async function reload(page) {
    await page.reload();
    await page.locator('.acct:not(.out)').waitFor();
    await page
      .locator('.bar')
      .getByTitle(/^New tab/)
      .first()
      .waitFor();
    await openHome(page);
  }
  for (const width of [390, 1440]) {
    const [a, b, author] = Array.from({ length: 3 }, () => schnorr.utils.randomSecretKey());
    const now = Math.floor(Date.now() / 1000);
    const name = 'Fixture Tool ' + width;
    const manifest = (title, age) =>
      sign(author, {
        kind: 35129,
        created_at: now - age,
        content: 'A small tool for testing',
        tags: [
          ['d', 'reaction-fixture'],
          ['title', title],
          ['x', digest],
          ['server', 'https://blossom.fixture.example'],
        ],
      });
    const v1 = manifest(name, 60),
      v2 = manifest(name + ' v2', 10);
    const coordinate = '35129:' + pubkey(author) + ':reaction-fixture';
    const follow = (key, keys) =>
      sign(key, {
        kind: 3,
        created_at: now - 65,
        content: '',
        tags: keys.map((k) => ['p', pubkey(k)]),
      });
    const profile = (key, name) =>
      sign(key, { kind: 0, created_at: now - 65, content: JSON.stringify({ name }), tags: [] });
    for (const relay of relays)
      for (const event of [
        v1,
        follow(a, [author]),
        follow(b, [a]),
        profile(a, 'Reader A'),
        profile(author, 'Fixture Author'),
      ])
        relay.add(event);
    const ca = await context(width, a),
      cb = await context(width, b);
    const pa = await ca.newPage(),
      pb = await cb.newPage();
    pa.setDefaultTimeout(20_000);
    pb.setDefaultTimeout(20_000);
    await signIn(pa);
    await openHome(pa);
    await pressed(pa, name, false);
    await shot(pa, width + '-unreacted');
    await quick(pa, name).click();
    await pressed(pa, name, true);
    await shot(pa, width + '-heart');
    const react = await eventually(
      () => events().find((e) => e.kind === 7 && e.pubkey === pubkey(a)),
      'published kind 7',
    );
    for (const tag of [
      ['a', coordinate],
      ['e', v1.id],
      ['p', v1.pubkey],
      ['k', '35129'],
    ])
      assert.ok(
        react.tags.some((t) => t[0] === tag[0] && t[1] === tag[1]),
        'missing ' + tag[0],
      );
    await reload(pa);
    await pressed(pa, name, true);
    await card(pa, name).getByRole('button', { name: 'About', exact: true }).click();
    await pa.locator('.napplet-about .napplet-own .rchip').first().waitFor();
    await shot(pa, width + '-about');
    await pa.locator('.napplet-about').getByRole('button', { name: 'Close', exact: true }).click();
    await signIn(pb);
    await openHome(pb);
    await card(pb, name)
      .locator('.napplet-reactors')
      .getByText('Reader A', { exact: true })
      .waitFor();
    for (const relay of relays) relay.add(v2);
    await reload(pb);
    await card(pb, name + ' v2')
      .locator('.napplet-reactors')
      .getByText('Reader A', { exact: true })
      .waitFor();
    assert.equal(await card(pb, name).count(), 1);
    await reload(pa);
    await pressed(pa, name + ' v2', true);
    await quick(pa, name + ' v2').click();
    const deletion = await eventually(
      () =>
        events().find(
          (e) =>
            e.kind === 5 &&
            e.pubkey === pubkey(a) &&
            e.tags.some((t) => t[0] === 'e' && t[1] === react.id),
        ),
      'published kind 5',
    );
    await reload(pa);
    await pressed(pa, name + ' v2', false);
    await reload(pb);
    await eventually(
      async () =>
        !(await card(pb, name + ' v2')
          .locator('.napplet-reactors')
          .count()),
      'followed vote deleted',
    );
    await card(pa, name + ' v2')
      .locator('.btn.primary')
      .click();
    await pa.locator('iframe.napplet-frame:visible').waitFor();
    const menu = pa.locator('.pane.cur .strip').getByTitle('Tile menu', { exact: true });
    await pa.locator('.napplet-frame:visible').waitFor();
    await menu.click();
    await shot(pa, width + '-tab-menu');
    await pa.getByText('Like', { exact: true }).last().waitFor();
    await shot(pa, width + '-tab-menu');
    await pa.getByText('Like', { exact: true }).last().click();
    await menu.click();
    await pa.getByText('Remove like', { exact: true }).waitFor();
    await pa.getByText('Remove like', { exact: true }).click();
    const guest = await context(width, null, width === 390 ? 'dark' : 'light');
    const pg = await guest.newPage();
    await pg.goto(base);
    await openHome(pg);
    await home(pg).locator('.napplet-quick').first().click();
    await shot(pg, width + '-signed-out');
    // The shared note behavior offers sign-in; it does not publish.
    assert.equal(events().filter((e) => e.pubkey === pubkey(a) && e.kind === 7).length, 1);
    console.log('ok', width, 'reaction', react.id, 'deletion', deletion.id);
    await ca.close();
    await cb.close();
    await guest.close();
  }
  assert.equal(errors.length, 0, errors.join('\n'));
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server?.kill();
  for (const socket of ws.clients) socket.terminate();
  ws.close();
  http.close();
  rmSync(temp, { recursive: true, force: true });
}
process.exit(process.exitCode ?? 0);
