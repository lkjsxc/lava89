// Production WASM SharedWorker and actual page engine client; only disposable loopback data.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { schnorr } from '@noble/curves/secp256k1.js';
import { bech32 } from '@scure/base';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { matchesActFilter } from '../../scripts/engine-acts-relay.mjs';
import { boot, client } from './notification-summary-client.mjs';

const secret = (seed) => Buffer.alloc(32, seed);
const pubkey = (seed) => Buffer.from(schnorr.getPublicKey(secret(seed))).toString('hex');
const key = (seed) => bech32.encode('nsec', bech32.toWords(secret(seed)));
const accounts = [pubkey(1), pubkey(2)];
const actor = pubkey(3);
const created_at = Math.floor(Date.now() / 1000) - 2;
function signedEvent(seed, kind, content, tags = []) {
  const event = { pubkey: pubkey(seed), created_at, kind, tags, content };
  const id = createHash('sha256')
    .update(JSON.stringify([0, event.pubkey, event.created_at, event.kind, tags, content]))
    .digest('hex');
  return {
    ...event,
    id,
    sig: Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), secret(seed))).toString('hex'),
  };
}
const note = (seed, content, tags) => signedEvent(seed, 1, content, tags);

const packageDir = process.env.LAVA89_ENGINE_PKG ?? 'tmp/engine-pkg';
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://fixture').pathname;
  if (path === '/')
    return res
      .writeHead(200, { 'content-type': 'text/html' })
      .end('<!doctype html><script type="module" src="/client.js"></script>');
  if (path === '/client.js')
    return res
      .writeHead(200, { 'content-type': 'text/javascript' })
      .end(client.outputFiles[0].text);
  if (path === '/shared.js')
    return res.writeHead(200, { 'content-type': 'text/javascript' }).end(boot);
  if (path === '/relay')
    return res
      .writeHead(200, { 'content-type': 'application/nostr+json' })
      .end(JSON.stringify({ limitation: { max_limit: 200 } }));
  if (!['/lava89_engine.js', '/lava89_engine_bg.wasm'].includes(path))
    return res.writeHead(404).end();
  try {
    res
      .writeHead(200, {
        'content-type': path.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
      })
      .end(await readFile(packageDir + path));
  } catch {
    res.end();
  }
});
const catalog = new Map();
const sockets = new Map();
const relayServer = new WebSocketServer({ server, path: '/relay' });
function deliver(socket, id, event) {
  if (socket.readyState === 1) socket.send(JSON.stringify(['EVENT', id, event]));
}
function publish(event) {
  catalog.set(event.id, event);
  for (const [socket, subs] of sockets) {
    for (const [id, filters] of subs) {
      if (filters.some((f) => matchesActFilter(event, f))) deliver(socket, id, event);
    }
  }
}
relayServer.on('connection', (socket) => {
  const subs = new Map();
  sockets.set(socket, subs);
  socket.on('close', () => sockets.delete(socket));
  socket.on('message', (raw) => {
    const [type, id, ...filters] = JSON.parse(String(raw));
    if (type === 'REQ') {
      subs.set(id, filters);
      for (const event of [...catalog.values()].sort((a, b) => b.created_at - a.created_at)) {
        if (filters.some((f) => matchesActFilter(event, f))) deliver(socket, id, event);
      }
      socket.send(JSON.stringify(['EOSE', id]));
    } else if (type === 'CLOSE') subs.delete(id);
    else if (type === 'EVENT') {
      const event = id;
      const digest = createHash('sha256')
        .update(
          JSON.stringify([
            0,
            event.pubkey,
            event.created_at,
            event.kind,
            event.tags,
            event.content,
          ]),
        )
        .digest('hex');
      assert.equal(digest, event.id);
      assert(
        schnorr.verify(
          Buffer.from(event.sig, 'hex'),
          Buffer.from(event.id, 'hex'),
          Buffer.from(event.pubkey, 'hex'),
        ),
      );
      assert.equal(event.kind, 10000, 'only the fixture mute may publish');
      publish(event);
      socket.send(JSON.stringify(['OK', event.id, true, '']));
    }
  });
});
let browser, context;
const wait = (page, predicate, arg) => page.waitForFunction(predicate, arg, { timeout: 25000 });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const snapshot = (page) =>
  page.evaluate(() => ({
    wakes: window.fixture.state.wakes,
    accountMessages: window.fixture.state.accountMessages,
    unread: window.fixture.engine.accounts.get().accounts.map((a) => [a.author.pubkey, a.unread]),
  }));
async function parity(page, account, count, name) {
  await wait(
    page,
    ({ account, count, name }) => {
      const badge = window.fixture.engine.accounts
        .get()
        .accounts.find((a) => a.author.pubkey === account)?.unread;
      const rows = window.fixture.state.rows[name];
      return (
        badge === count &&
        (name === null ||
          (Array.isArray(rows) && rows.filter((r) => r.unread === true).length === count))
      );
    },
    { account, count, name },
  );
}
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-background-networking'],
    ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
  });
  context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(origin + '/')
      ? route.continue()
      : route.abort(),
  );
  const pages = [await context.newPage(), await context.newPage()];
  for (const page of pages) {
    await page.goto(origin);
    await wait(page, () => window.fixture?.engine.accountState.get().phase === 'ready');
    await page.evaluate(
      (url) => window.fixture.relays(url),
      origin.replace('http:', 'ws:') + '/relay',
    );
  }
  for (let i = 0; i < 2; i++) {
    assert.equal(
      await pages[0].evaluate(
        async (key) => (await window.fixture.engine.act({ a: 'account.add', how: 'key', key })).ok,
        key(i + 1),
      ),
      true,
    );
  }
  for (const page of pages) for (const account of accounts) await parity(page, account, 0, null);
  const first = note(3, 'first mention', [['p', accounts[0]]]);
  publish(first);
  publish(note(4, 'second account', [['p', accounts[1]]]));
  for (const page of pages) for (const account of accounts) await parity(page, account, 1, null);
  for (let i = 0; i < 2; i++) {
    await pages[i].evaluate(
      (account) => window.fixture.open('news', { source: 'notifications', account }),
      accounts[i],
    );
    await parity(pages[i], accounts[i], 1, 'news');
  }
  // Unrelated arrivals force a real store revision, with neither account summary changed.
  await pages[0].evaluate(
    (account) => window.fixture.open('global', { source: 'global', account }),
    accounts[0],
  );
  await wait(pages[0], () => Array.isArray(window.fixture.state.rows.global));
  await pause(1200);
  const before = await Promise.all(pages.map(snapshot));
  const unrelated = note(5, 'unrelated stored note');
  publish(unrelated);
  await wait(
    pages[0],
    (id) => window.fixture.state.rows.global.some((r) => r.key === id),
    unrelated.id,
  );
  await pause(1000);
  const after = await Promise.all(pages.map(snapshot));
  for (let i = 0; i < 2; i++) {
    assert.equal(
      after[i].accountMessages,
      before[i].accountMessages,
      'unchanged account broadcast',
    );
    assert.equal(after[i].wakes, before[i].wakes, 'unchanged account signal');
  }
  const seen = await pages[0].evaluate(
    (account) => window.fixture.engine.act({ a: 'seen', as: account }),
    accounts[0],
  );
  assert.equal(seen.ok, true, `mark notifications seen: ${JSON.stringify(seen.error)}`);
  await parity(pages[0], accounts[0], 0, 'news');
  await parity(pages[1], accounts[0], 0, null);
  publish(note(3, 'same-second new mention', [['p', accounts[0]]]));
  await parity(pages[0], accounts[0], 1, 'news');
  await parity(pages[1], accounts[0], 1, null);
  // A mute edit needs a verified list or completed absence, not just loaded notifications.
  const existingWord = 'fixture-muted-word';
  publish(signedEvent(1, 10000, '', [['word', existingWord]]));
  await pages[0].evaluate(
    (account) => window.fixture.open('mutes', { source: 'mutes', account }),
    accounts[0],
  );
  await wait(
    pages[0],
    (word) => window.fixture.state.rows.mutes?.some((r) => r.target?.word === word),
    existingWord,
  );
  await pages[0].evaluate(() => window.fixture.close('mutes'));
  const mute = await pages[0].evaluate(
    ({ account, actor }) =>
      window.fixture.engine.act({
        a: 'mute',
        as: account,
        target: { k: 'person', pubkey: actor },
        visibility: 'public',
        on: true,
      }),
    { account: accounts[0], actor },
  );
  assert.equal(mute.ok, true, `mute fixture actor: ${JSON.stringify(mute.error)}`);
  await parity(pages[0], accounts[0], 0, 'news');
  await parity(pages[1], accounts[0], 0, null);
  await parity(pages[1], accounts[1], 1, 'news');
  console.log('ok notification-summary-browser', JSON.stringify({ before, after }));
} finally {
  await context?.close();
  await browser?.close();
  for (const socket of relayServer.clients) socket.terminate();
  await new Promise((resolve) => relayServer.close(resolve));
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
