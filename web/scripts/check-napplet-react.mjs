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
import { checkPost } from './check-napplet-post-scenario.mjs';
import { emoji } from './check-napplet-react-controls.mjs';
import { checkReactions } from './check-napplet-react-scenario.mjs';

const repository = resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'napplet-react-'));
const post = process.argv.includes('--post');
const shots = post ? process.env.NAPPLET_POST_SHOTS : process.env.NAPPLET_REACT_SHOTS;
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
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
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
  throw new Error(`Timed out: ${name}`);
}

try {
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const relayUrl = `ws://127.0.0.1:${http.address().port}`;
  cpSync(resolve(repository, 'dist'), temp, { recursive: true });
  writeFileSync(join(temp, `fixture-${digest}.txt`), artifact);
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
    writeFileSync(file, `${hook}\n${source}`);
  }
  server = spawn(
    process.execPath,
    ['scripts/serve.ts', `--dist=${temp}`, '--port=0', `--test-relay=${relayUrl}`],
    { cwd: join(repository, 'web') },
  );
  const [printed] = await once(server.stdout, 'data');
  const base = String(printed).trim();
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: ['--no-sandbox', '--disable-background-networking', '--ignore-certificate-errors'],
  });
  async function context(width, key, theme = 'light', locale = 'en-US') {
    const ctx = await browser.newContext({
      viewport: { width, height: width < 500 ? 844 : 900 },
      locale,
      colorScheme: theme,
      serviceWorkers: 'block',
    });
    await ctx.addInitScript(
      ({ relayUrl, pubkey }) => {
        if (location.protocol !== 'http:') return;
        Object.defineProperty(globalThis, 'SharedWorker', { value: undefined });
        const relays = [relayUrl, `${relayUrl}/second`].map((url) => ({
          url,
          read: true,
          write: true,
          search: true,
        }));
        for (const id of ['', pubkey])
          if (!localStorage.getItem(`lkjstr:relays:${id}`))
            localStorage.setItem(`lkjstr:relays:${id}`, JSON.stringify(relays));
        const tile = { type: 'pane', id: 'g', tabs: ['global'], active: 'global' };
        for (const id of ['guest', 'main'])
          if (!localStorage.getItem(`lkjstr:layout:${id}`))
            localStorage.setItem(`lkjstr:layout:${id}`, JSON.stringify(tile));
        if (!localStorage.getItem('lkjstr:migration'))
          localStorage.setItem('lkjstr:migration', JSON.stringify('owner-audit-1'));
        if (pubkey)
          globalThis.nostr = {
            getPublicKey: async () => pubkey,
            signEvent: (event) => globalThis.fixtureSign(event),
          };
      },
      { relayUrl, pubkey: key ? pubkey(key) : '' },
    );
    if (key) await ctx.exposeFunction('fixtureSign', (event) => sign(key, event));
    ctx.on('page', (page) => page.on('pageerror', (error) => errors.push(String(error))));
    await ctx.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.href === emoji.url)
        return route.fulfill({ contentType: 'image/svg+xml', body: emoji.image });
      return url.origin === base || url.host === new URL(relayUrl).host
        ? route.continue()
        : route.abort();
    });
    return ctx;
  }
  const home = (page) => page.locator('.napplets-home:visible');
  async function openHome(page) {
    if (await home(page).count()) return;
    const existing = page.locator('.tab').filter({ hasText: /^(Napplets|ナプレット)$/ });
    if (await existing.count()) {
      await existing.first().click();
    } else {
      await page
        .locator('.bar')
        .getByTitle(/^(New tab|新しいタブ)/)
        .first()
        .click();
      await page
        .locator('.launcher:visible')
        .getByRole('button', { name: /^(Napplets|ナプレット)/ })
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
      .locator('.event-collection > .note')
      .filter({ has: page.locator('.napplet-pick b', { hasText: new RegExp(`^${name}$`) }) });
  const quick = (page, name) => card(page, name).locator('.a-heart');
  async function pressed(page, name, on) {
    await eventually(
      async () =>
        (await quick(page, name)
          .getAttribute('aria-pressed', { timeout: 1500 })
          .catch(() => null)) === String(on),
      `${name} pressed=${on}`,
    );
  }
  async function reload(page) {
    await page.reload();
    await page.locator('.acct:not(.out)').waitFor();
    await page
      .locator('.bar')
      .getByTitle(/^(New tab|新しいタブ)/)
      .first()
      .waitFor();
    await openHome(page);
  }
  for (const width of [390, 1440])
    await (post ? checkPost : checkReactions)({
      width,
      base,
      digest,
      sign,
      pubkey,
      key: schnorr.utils.randomSecretKey,
      add: (event) => relays.forEach((relay) => relay.add(event)),
      events,
      eventually,
      context,
      home,
      openHome,
      signIn,
      card,
      quick,
      pressed,
      reload,
      shot,
    });
  assert.ok(
    relays.every((relay) => relay.opened() > 0),
    'both loopback relays were used',
  );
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
