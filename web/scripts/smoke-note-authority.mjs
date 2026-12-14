import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium, firefox } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { eventDigest, validEvent } from '../../scripts/nostr/event.mjs';

const dist = process.argv[2] ?? 'dist';
const expectStale = process.argv.includes('--expect-stale');
const compose = '.view[data-kind="compose"]:visible';
const secret = schnorr.utils.randomSecretKey();
const pubkey = Buffer.from(schnorr.getPublicKey(secret)).toString('hex');
const types = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
};
const csp = (await readFile(new URL('./workspace.csp', import.meta.url), 'utf8')).trim();
const frames = [];
let base;
let relay;
const server = createServer(async (request, response) => {
  const path = new URL(request.url, base).pathname;
  if (path === '/relay') {
    response.writeHead(200, { 'Content-Type': 'application/nostr+json' });
    return response.end('{}');
  }
  try {
    const file = join(dist, path === '/' ? 'index.html' : path);
    const body = await readFile(file);
    response.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'Content-Security-Policy': csp.replace(/connect-src [^;]+/, `connect-src 'self' ${relay}`),
    });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
const sockets = new WebSocketServer({ server, path: '/relay' });
sockets.on('connection', (peer) => {
  peer.on('message', (frame) => {
    const [type, value] = JSON.parse(String(frame));
    if (type === 'REQ') peer.send(JSON.stringify(['EOSE', value]));
    if (type === 'EVENT' && value.kind === 1) {
      frames.push({
        event: value,
        accept: () => peer.send(JSON.stringify(['OK', value.id, true, ''])),
      });
    }
  });
});
const listening = once(server, 'listening');
server.listen(0, '127.0.0.1');
await listening;
base = `http://127.0.0.1:${server.address().port}`;
relay = `${base.replace('http:', 'ws:')}/relay`;

async function contextFor(browser) {
  const context = await browser.newContext({ serviceWorkers: 'block', locale: 'en-US' });
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
  );
  await context.exposeFunction('fixtureSign', (event) => {
    const digest = eventDigest(event);
    return {
      ...event,
      id: digest.toString('hex'),
      sig: Buffer.from(schnorr.sign(digest, secret)).toString('hex'),
    };
  });
  await context.addInitScript(
    ({ base, relay, pubkey }) => {
      if (location.origin !== base) return;
      const role = new URLSearchParams(location.search).get('role');
      const relays = [{ url: relay, read: true, write: true, search: false }];
      const reader = { type: 'pane', id: 'reader', tabs: ['global'], active: 'global' };
      const writer = { type: 'pane', id: 'writer', tabs: ['compose'], active: 'compose' };
      const put = (key, value) => localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
      put('layout:guest', reader);
      put('layout:main', {
        type: 'split',
        id: 'both',
        dir: 'row',
        sizes: [0.6, 0.4],
        children: [reader, writer],
      });
      put('settings', { language: 'en', relaySync: false });
      put('relays:', relays);
      const author = localStorage.getItem('posting-fixture-author');
      if (author) put(`relays:${author}`, relays);
      window.fixture = {
        ready: 0,
        reconnects: 0,
        signatures: 0,
        results: new Map(),
        active: '',
        publishRequests: new Set(),
        publishFailures: 0,
      };
      window.nostr = {
        getPublicKey: async () => pubkey,
        signEvent(event) {
          if (event.kind === 1) window.fixture.signatures++;
          return window.fixtureSign(event);
        },
      };
      const [NativeShared, NativeChannel] = [window.SharedWorker, window.MessageChannel];
      const observe = (port) => {
        const post = port.postMessage.bind(port);
        port.postMessage = (message, ...transfers) => {
          if (message.t === 'act' && message.action.a === 'publish') {
            window.fixture.publishRequests.add(message.req);
          }
          return post(message, ...transfers);
        };
        port.addEventListener('message', ({ data: message }) => {
          const { fixture } = window;
          if (message.t === 'ready') fixture.ready++;
          if (message.t === 'reconnect') fixture.reconnects++;
          if (message.t === 'accounts') {
            fixture.active = message.active;
            fixture.accounts = message.accounts.map(({ author }) => author.pubkey);
            for (const account of fixture.accounts) put(`relays:${account}`, relays);
          }
          if (message.t === 'result' && message.req.startsWith('fixture-')) {
            fixture.results.set(message.req, message.ok);
          }
          if (
            message.t === 'result' &&
            fixture.publishRequests.delete(message.req) &&
            !message.ok
          ) {
            fixture.publishFailures++;
          }
        });
      };
      if (role === 'dedicated') {
        window.SharedWorker = undefined;
        window.MessageChannel = class extends NativeChannel {
          constructor() {
            super();
            observe(this.port1);
          }
        };
      } else {
        window.SharedWorker = class extends NativeShared {
          constructor(url, options) {
            super(
              url,
              role === 'account'
                ? { ...options, name: `${options.name}:fixture-account` }
                : options,
            );
            observe(this.port);
            window.fixture.port = this.port;
          }
        };
      }
    },
    { base, relay, pubkey },
  );
  return context;
}

async function act(page, action) {
  const req = await page.evaluate((action) => {
    const req = `fixture-${crypto.randomUUID()}`;
    window.fixture.port.postMessage({ t: 'act', req, action });
    return req;
  }, action);
  await page.waitForFunction((req) => window.fixture.results.has(req), req);
  assert.equal(await page.evaluate((req) => window.fixture.results.get(req), req), true);
}

async function checkpoint(page, account, content) {
  return page.evaluate(
    ([account, content]) =>
      new Promise((resolve, reject) => {
        const opening = indexedDB.open('lkjstr-wasm');
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const db = opening.result;
          const tx = db.transaction('kv');
          const request = tx.objectStore('kv').get(`note-outbox:${account}`);
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
          tx.oncomplete = () => {
            db.close();
            const event = JSON.parse(request.result ?? '[]').find(
              (row) => row.event?.content === content,
            )?.event;
            resolve(event ? { id: event.id, sig: event.sig } : null);
          };
        };
      }),
    [account, content],
  );
}

async function check(browser, name, role) {
  const context = await contextFor(browser);
  const body = `Keep this post through account refresh in ${name} ${role}`;
  const noteFrames = () => frames.filter(({ event }) => event.content === body);
  try {
    const operator = await context.newPage();
    await operator.goto(`${base}/?role=account`);
    await operator.waitForFunction(() => window.fixture?.ready);
    await act(operator, { a: 'account.add', how: 'create' });
    const spare = await operator.evaluate(() => window.fixture.active);
    if (role === 'shared') {
      await operator.locator('.acct').click();
      await operator.getByRole('menuitem', { name: 'Add account', exact: true }).click();
      await operator.locator('.view[data-kind="login"]:visible [data-f="extension"]').click();
      await operator.waitForFunction((key) => window.fixture.active === key, pubkey);
    } else await act(operator, { a: 'account.add', how: 'create' });
    const author = await operator.evaluate(() => {
      localStorage.setItem('posting-fixture-author', window.fixture.active);
      return window.fixture.active;
    });
    assert.ok(author && spare && author !== spare);

    const page = await context.newPage();
    await page.goto(`${base}/?role=${role}`);
    await page.waitForFunction((spare) => window.fixture?.accounts?.includes(spare), spare);
    await act(operator, { a: 'account.remove', pubkey: spare });
    await operator.waitForFunction((spare) => !window.fixture.accounts.includes(spare), spare);
    await page.bringToFront();
    const editor = page.locator(compose);
    await editor.locator('textarea').fill(body);
    await editor.getByRole('button', { name: 'Post', exact: true }).click();
    const draft = editor.locator('.cdraft').filter({ hasText: body });
    const retry = draft.getByRole('button', { name: 'Retry', exact: true });
    await draft.and(editor.locator('[data-phase="failed"]')).waitFor();
    await retry.waitFor();
    await page.waitForFunction(() => window.fixture.publishFailures === 1);
    assert.equal(noteFrames().length, 0);
    assert.equal(await checkpoint(page, author, body), null);
    assert.equal(await editor.locator('.csend[data-phase="sent"]').count(), 0);

    await retry.click();
    if (expectStale) {
      await page.waitForFunction(() => window.fixture.publishFailures === 2);
      await draft.and(editor.locator('[data-phase="failed"]')).waitFor();
      await retry.waitFor();
      assert.equal(await page.evaluate(() => window.fixture.reconnects), 0);
      assert.equal(noteFrames().length, 0);
      assert.equal(await checkpoint(page, author, body), null);
      console.log(`ok ${name} ${role} reproduced second checkpoint failure`);
      return;
    }

    await page.waitForFunction(
      (spare) => window.fixture.reconnects === 1 && !window.fixture.accounts.includes(spare),
      spare,
    );
    await draft.and(editor.locator('[data-phase="sending"]')).waitFor();
    const deadline = Date.now() + 5_000;
    while (!noteFrames().length && Date.now() < deadline) await delay(25);
    assert.equal(noteFrames().length, 1);
    const [{ event, accept }] = noteFrames();
    assert.equal(validEvent(event), true);
    assert.equal(event.pubkey, author);
    assert.deepEqual(await checkpoint(page, author, body), { id: event.id, sig: event.sig });
    assert.equal(await editor.locator('.csend[data-phase="sent"]').count(), 0);
    accept();
    await editor.locator(`.csend[data-phase="sent"][data-event="${event.id}"]`).waitFor();
    await draft.waitFor({ state: 'detached' });
    assert.equal(noteFrames().length, 1);
    assert.equal(await page.evaluate(() => window.fixture.signatures), role === 'shared' ? 2 : 0);
    console.log(`ok ${name} ${role} retained draft, committed one event and painted its OK`);
  } finally {
    await context.close();
  }
}

try {
  for (const [name, engine] of Object.entries({ chromium, firefox })) {
    const browser = await engine.launch();
    try {
      for (const role of ['shared', 'dedicated']) await check(browser, name, role);
    } finally {
      await browser.close();
    }
  }
} finally {
  secret.fill(0);
  for (const client of sockets.clients) client.terminate();
  await new Promise((resolve) => sockets.close(resolve));
  await new Promise((resolve) => server.close(resolve));
}
