// Run after build:real. Both test signers and their relay are disposable.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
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
import { bech32 } from '@scure/base';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from '../../scripts/browser-relay.mjs';

const repository = resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'nip22-comments-'));
const shots = process.env.NIP22_SHOTS;
const relay = fakeRelay();
const http = createServer((_, response) => {
  response.setHeader('Content-Type', 'application/nostr+json');
  response.end(JSON.stringify({ limitation: { max_limit: 200 } }));
});
const sockets = new WebSocketServer({ server: http });
sockets.on('connection', (socket) =>
  relay.route({
    send: (value) => socket.send(value),
    onMessage: (listen) => socket.on('message', listen),
    onClose: (listen) => socket.on('close', listen),
  }),
);

const pk = (key) => Buffer.from(schnorr.getPublicKey(key)).toString('hex');
function sign(key, { kind, tags, content, created_at }) {
  const pubkey = pk(key);
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex');
  return { id, pubkey, kind, created_at, tags, content, sig };
}
const author = schnorr.utils.randomSecretKey();
const reader = schnorr.utils.randomSecretKey();
const slug = 'discussion-fixture';
const coord = `30023:${pk(author)}:${slug}`;
const when = Math.floor(Date.now() / 1000) - 60;
const tlv = (type, bytes) => Buffer.concat([Buffer.from([type, bytes.length]), bytes]);
const address = Buffer.concat([
  tlv(0, Buffer.from(slug)),
  tlv(2, Buffer.from(pk(author), 'hex')),
  tlv(3, Buffer.from([0, 0, 0x75, 0x47])),
]);
const articlePath = `/a/${bech32.encode('naddr', bech32.toWords(address), 1000)}`;
const notePath = (id) => `/n/${bech32.encode('note', bech32.toWords(Buffer.from(id, 'hex')))}`;
const visible = '.view[data-kind="thread"]:visible';
const row = (page, id) => page.locator(`${visible} [data-note="${id}"]`);
const focus = (page, id) => row(page, id).and(page.locator('.th-focus'));
const composer = (page) => page.locator(`${visible} .tsay`);
const field = (page) => composer(page).locator('textarea');
const tags = (event, names) => event.tags.filter(([name]) => names.includes(name));
const screenshot = async (page, name) => {
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};

async function eventually(fn, label) {
  const deadline = Date.now() + 30_000;
  do {
    const found = await fn();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${label}`);
}

async function checkpoint(page, [account, id]) {
  return page.evaluate(
    ([account, id]) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('lkjstr-wasm');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('kv');
          const get = tx.objectStore('kv').get(`note-outbox:${account}`);
          get.onerror = () => reject(get.error);
          get.onsuccess = () =>
            resolve(JSON.parse(get.result ?? '[]').some((entry) => entry.status.id === id));
          tx.oncomplete = () => db.close();
        };
      }),
    [account, id],
  );
}

let browser, server;
try {
  if (shots) mkdirSync(shots, { recursive: true });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const url = `ws://127.0.0.1:${http.address().port}/`;
  cpSync(join(repository, 'dist'), temp, { recursive: true });
  const workers = readdirSync(temp).filter((name) =>
    /^engine-(shared|worker)-[a-f0-9]{16}\.js$/.test(name),
  );
  assert.ok(workers.length > 0, 'real Worker assets are required');
  for (const name of workers) {
    const file = join(temp, name);
    const source = readFileSync(file, 'utf8');
    rmSync(file);
    writeFileSync(
      file,
      `const NativeSocket = self.WebSocket;
      self.WebSocket = class extends NativeSocket {
        constructor(address, protocols) {
          if (new URL(address).href !== ${JSON.stringify(url)}) throw new Error('Non-fixture relay blocked');
          super(address, protocols);
        }
      };\n${source}`,
    );
  }
  server = spawn(
    process.execPath,
    ['scripts/serve.ts', `--dist=${temp}`, '--port=0', `--test-relay=${new URL(url).origin}`],
    { cwd: join(repository, 'web'), stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const base = await Promise.race([
    once(server.stdout, 'data', { signal: AbortSignal.timeout(10_000) }).then(([data]) =>
      String(data).trim(),
    ),
    once(server, 'exit').then(([code]) => {
      throw new Error(`Fixture server exited ${code} before listening`);
    }),
  ]);
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  const client = async (secret) => {
    const context = await browser.newContext({
      locale: 'en-US',
      serviceWorkers: 'block',
      viewport: { width: 1100, height: 900 },
    });
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    );
    await context.exposeFunction('fixtureSign', (event) => sign(secret, event));
    await context.addInitScript(
      ({ url, pubkey }) => {
        Object.defineProperty(globalThis, 'SharedWorker', { value: undefined });
        const NativeChannel = globalThis.MessageChannel;
        globalThis.MessageChannel = class extends NativeChannel {
          constructor() {
            super();
            this.port1.addEventListener('message', ({ data }) => {
              if (data?.t === 'ready') globalThis.fixturePort = this.port1;
            });
          }
        };
        const put = (key, value) => {
          if (!localStorage.getItem(`lkjstr:${key}`))
            localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
        };
        const layout = { type: 'pane', id: 'g', tabs: ['global'], active: 'global' };
        put('migration', 'owner-audit-1');
        put('layout:guest', layout);
        put('layout:main', layout);
        for (const key of ['', pubkey])
          put(`relays:${key}`, [{ url, read: true, write: true, search: true }]);
        globalThis.nostr = { getPublicKey: async () => pubkey, signEvent: globalThis.fixtureSign };
      },
      { url, pubkey: pk(secret) },
    );
    const page = await context.newPage();
    await page.goto(base);
    await page.locator('.acct.out').click();
    await page.locator('.view[data-kind="account"]:visible [data-f="extension"]').click();
    await page.locator('.acct:not(.out)').waitFor();
    return page;
  };
  const open = async (page, path, id) => {
    await page.goto(base + path);
    await focus(page, id).waitFor();
  };
  const sent = (predicate) =>
    eventually(() => relay.published.find(predicate), 'signed event at relay');
  const reply = async (page, text) => {
    await field(page).fill(text);
    await composer(page).getByRole('button', { name: 'Reply', exact: true }).click();
    return sent((event) => event.content === text);
  };
  const act = (page, action, wait = false) =>
    page.evaluate(
      async ({ input, wait }) => {
        const port = globalThis.fixturePort;
        const result =
          wait &&
          new Promise((resolve, reject) => {
            const stop = () => port.removeEventListener('message', receive);
            const timeout = setTimeout(() => {
              stop();
              reject(new Error('Action timed out'));
            }, 15_000);
            const receive = ({ data }) => {
              if (data.t !== 'result' || data.req !== input.req) return;
              clearTimeout(timeout);
              stop();
              if (data.ok) resolve();
              else reject(new Error(`Action failed: ${data.error?.code ?? 'unknown'}`));
            };
            port.addEventListener('message', receive);
          });
        port.postMessage(input);
        if (wait) await result;
      },
      {
        wait,
        input: {
          t: 'act',
          req: randomUUID(),
          action,
        },
      },
    );

  const legacyRoot = sign(author, {
    kind: 1,
    created_at: when,
    content: 'Legacy discussion',
    tags: [],
  });
  relay.add(legacyRoot);
  relay.add(sign(reader, { kind: 10000, created_at: when, content: '', tags: [] }));
  const [a, b] = await Promise.all([client(author), client(reader)]);
  const publishArticle = async (revision) => {
    const text = `Article body ${revision}`;
    await act(a, {
      a: 'publish',
      as: pk(author),
      what: {
        k: 'note',
        draft: { text, longForm: { identifier: slug, title: `Article revision ${revision}` } },
      },
    });
    const event = await sent((candidate) => candidate.content === text);
    assert.equal(event.kind, 30023);
    assert.equal(event.pubkey, pk(author));
    return event;
  };
  const first = await publishArticle(1);
  await open(b, articlePath, first.id);
  const direct = await reply(b, 'Direct article comment');
  assert.equal(direct.kind, 1111);
  assert.equal(direct.pubkey, pk(reader));
  assert.deepEqual(tags(direct, ['A', 'K', 'P', 'a', 'e', 'k', 'p']), [
    ['A', coord, url],
    ['K', '30023'],
    ['P', pk(author)],
    ['a', coord, url],
    ['e', first.id, url, pk(author)],
    ['k', '30023'],
    ['p', pk(author)],
  ]);
  await row(b, direct.id).waitFor();
  await screenshot(b, 'article-direct');

  await open(a, articlePath, first.id);
  await row(a, direct.id).and(a.locator('.th-reply')).waitFor();
  await open(a, notePath(direct.id), direct.id);
  await row(a, first.id).waitFor();
  const nested = await reply(a, 'Nested article reply');
  assert.equal(nested.kind, 1111);
  assert.equal(nested.pubkey, pk(author));
  const rootHint = tags(nested, ['A'])[0]?.[2];
  assert.ok(rootHint === '' || rootHint === url);
  assert.deepEqual(tags(nested, ['A', 'K', 'P', 'a', 'e', 'k', 'p']), [
    ['A', coord, rootHint],
    ['K', '30023'],
    ['P', pk(author)],
    ['e', direct.id, url, pk(reader)],
    ['k', '1111'],
    ['p', pk(reader)],
  ]);
  await row(b, nested.id).waitFor();
  await eventually(() => checkpoint(a, [pk(author), nested.id]), 'committed signed comment');
  await eventually(() => checkpoint(b, [pk(reader), direct.id]), 'committed direct comment');
  await Promise.all([a.reload(), b.reload()]);
  await row(b, direct.id).waitFor();
  await row(b, nested.id).waitFor();
  await open(a, notePath(nested.id), nested.id);
  await row(a, first.id).waitFor();
  await row(a, direct.id).waitFor();
  await screenshot(a, 'nested-after-refresh');

  await field(b).fill('Draft across the article revision');
  const second = await publishArticle(2);
  await focus(b, second.id).waitFor();
  await row(b, direct.id).waitFor();
  await row(b, nested.id).waitFor();
  await field(b).waitFor({ state: 'detached' });
  await focus(b, second.id).locator('.a-reply').click();
  assert.equal(await field(b).inputValue(), 'Draft across the article revision');
  await screenshot(b, 'article-revision');

  await act(
    b,
    {
      a: 'mute',
      as: pk(reader),
      target: { k: 'thread', id: first.id },
      on: true,
      visibility: 'public',
    },
    true,
  );
  const targets = (event, id) => tags(event, ['e']).some((tag) => tag[1] === id);
  await sent((event) => event.kind === 10000 && targets(event, first.id));
  await b.getByText(nested.content, { exact: true }).waitFor({ state: 'hidden' });
  await act(b, { a: 'publish', as: pk(reader), what: { k: 'delete', id: direct.id } }, true);
  await sent((event) => event.kind === 5 && targets(event, direct.id));

  await open(a, articlePath, second.id);
  await a.getByText(direct.content, { exact: true }).waitFor({ state: 'hidden' });
  await row(a, nested.id).waitFor();
  await screenshot(a, 'deleted-parent-gap');

  await open(a, notePath(legacyRoot.id), legacyRoot.id);
  const legacy = await reply(a, 'Legacy kind one reply');
  assert.equal(legacy.kind, 1);
  assert.ok(tags(legacy, ['e']).some((tag) => tag[1] === legacyRoot.id));
  process.stdout.write('ok nip22 two-client loopback discussions\n');
} finally {
  await browser?.close();
  server?.kill();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  http.close();
  rmSync(temp, { recursive: true, force: true });
}
