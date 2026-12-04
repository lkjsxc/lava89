// Real Worker and signed loopback events, no public relays or payment.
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
import { bech32, installExtension } from './smoke-visitors.mjs';

const before = process.env.ACT_QUOTE_BEFORE === '1';
const shots = process.env.ACT_QUOTE_SHOTS;
const dist = resolve(process.env.ACT_QUOTE_DIST ?? 'dist');
const tls = process.env.ACT_QUOTE_TLS;
const providerOrigin = 'https://zap.fixture.invalid';
const now = Number(process.env.ACT_QUOTE_NOW ?? Math.floor(Date.now() / 1000));
const pub = (seed) => Buffer.from(schnorr.getPublicKey(Buffer.alloc(32, seed))).toString('hex');
function make(seed, kind, content, tags, age = 30) {
  const pubkey = pub(seed);
  const created_at = now - age;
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
    sig: Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), Buffer.alloc(32, seed))).toString('hex'),
  };
}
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
assert.equal(seed.recipient, pub(2));
const original = make(7, 1, 'Original post body', []);
const delayed = make(8, 1, 'Delayed original body', []);
const cw = make(9, 1, 'Hidden warning body', [['content-warning', 'Warning']]);
const muted = make(10, 1, 'Muted private body', []);
const deep = make(11, 1, 'Intermediate quote body', [['q', original.id]]);
const quote = (content, id, age) => make(2, 1, content, [['q', id]], age);
const cases = [
  ['text', quote('Text quote target', original.id, 80)],
  ['pure', quote('nostr:' + bech32('note', original.id), original.id, 81)],
  ['loading', quote('Delayed quote target', delayed.id, 82)],
  ['missing', quote('Missing quote target', 'a'.repeat(64), 83)],
  ['cw', quote('Warning quote target', cw.id, 84)],
  ['muted', quote('Muted quote target', muted.id, 85)],
  ['deep', quote('Deeper quote target', deep.id, 86)],
];
const profiles = [2, 3, 7, 8, 9, 10, 11].map((n) =>
  make(
    n,
    0,
    JSON.stringify(
      n === 2 ? { name: 'Reader', lud16: 'receiver@zap.fixture.invalid' } : { name: 'Person ' + n },
    ),
    [],
    100,
  ),
);
const mute = make(2, 10000, '', [['p', muted.pubkey]], 100);
const follow = make(
  2,
  3,
  '',
  [3, 7, 8, 9, 11].map((n) => ['p', pub(n)]),
  100,
);
const quoteNews = make(
  3,
  1,
  'Ordinary quote notification',
  [
    ['q', cases[0][1].id],
    ['p', pub(2)],
  ],
  25,
);
const catalog = [
  original,
  delayed,
  cw,
  muted,
  deep,
  mute,
  follow,
  quoteNews,
  ...profiles,
  ...cases.map((c) => c[1]),
];
const ids = new Map();
const app = createServer((req, res) => {
  const file = resolve(dist, '.' + new URL(req.url, 'http://fixture.invalid').pathname);
  const path = file.startsWith(dist + '/') && existsSync(file) ? file : resolve(dist, 'index.html');
  const mime = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.wasm': 'application/wasm',
    '.json': 'application/json',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain',
  }[extname(path)];
  if (!mime) return res.writeHead(204).end();
  const csp = readFileSync('web/scripts/workspace.csp', 'utf8').trim();
  res.setHeader('Content-Type', mime);
  res.setHeader(
    'Content-Security-Policy',
    csp.replace("connect-src 'self'", "connect-src 'self' " + relayUrl),
  );
  return res.end(readFileSync(path));
});
const listen = async (server) => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
};
const base = 'http://127.0.0.1:' + (await listen(app));
const relayUrl = base.replace('http:', 'ws:');
const provider = createHttps(
  {
    key: readFileSync(tls + '/key.pem'),
    cert: readFileSync(tls + '/cert.pem'),
  },
  (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');
    if (req.url !== '/.well-known/lnurlp/receiver') return res.writeHead(404).end();
    res.end(
      JSON.stringify({
        tag: 'payRequest',
        allowsNostr: true,
        nostrPubkey: seed.provider,
        callback: 'https://zap.fixture.invalid/callback',
        minSendable: 1000,
        maxSendable: 1000000,
        metadata: JSON.stringify([
          ['text/plain', 'Fixture'],
          ['text/identifier', 'receiver@zap.fixture.invalid'],
        ]),
      }),
    );
  },
);
const tlsPort = await listen(provider);
for (const [i, [name, target]] of cases.entries()) {
  const reaction = make(
    3,
    7,
    '+',
    [
      ['e', target.id],
      ['p', target.pubkey],
      ['k', '1'],
    ],
    10 + i,
  );
  const repost = make(
    3,
    6,
    JSON.stringify(target),
    [
      ['e', target.id],
      ['p', target.pubkey],
    ],
    10 + i,
  );
  const request = make(
    3,
    9734,
    '',
    [
      ['e', target.id],
      ['p', target.pubkey],
      ['amount', '21000'],
      ['relays', relayUrl],
    ],
    10 + i,
  );
  native.stdin.write(
    JSON.stringify({
      op: 'invoice',
      request: JSON.stringify(request),
      at: request.created_at,
      // A multi-payment fixture needs one payment hash per receipt.
      preimageByte: i + 1,
    }) + '\n',
  );
  const { fixtureReceipt } = await next();
  catalog.push(reaction, repost, fixtureReceipt);
  ids.set(name, {
    reaction: 'notification:reaction:' + target.id + ':❤️',
    repost: 'notification:repost:' + target.id + ':',
    zap: fixtureReceipt.id,
  });
}
const sockets = new WebSocketServer({ server: app });
const subscriptions = new Map();
const held = new Set();
const waitingForBody = (filters) => filters.some((f) => f.ids?.some((id) => held.has(id)));
let activeKind = 7;
let publicationCount = 0;
const send = (socket, data) => {
  if (socket.readyState === 1) socket.send(JSON.stringify(data));
};
sockets.on('connection', (socket) => {
  const subs = new Map();
  subscriptions.set(socket, subs);
  socket.on('close', () => subscriptions.delete(socket));
  socket.on('message', (raw) => {
    const [command, id, ...filters] = JSON.parse(String(raw));
    if (command === 'CLOSE') return void subs.delete(id);
    if (command === 'EVENT') {
      publicationCount++;
      return send(socket, ['OK', id.id, false, 'read-only fixture']);
    }
    if (command !== 'REQ') return;
    subs.set(id, filters);
    const events = catalog.filter(
      (e) => !held.has(e.id) && (![6, 7, 9735].includes(e.kind) || e.kind === activeKind),
    );
    const seen = new Set();
    for (const f of filters)
      for (const event of events.filter((e) => matchesActFilter(e, f)).slice(0, f.limit ?? 200)) {
        if (seen.has(event.id)) continue;
        seen.add(event.id);
        send(socket, ['EVENT', id, event]);
      }
    if (!waitingForBody(filters)) send(socket, ['EOSE', id]);
  });
});
function release(event) {
  held.delete(event.id);
  for (const [socket, subs] of subscriptions)
    for (const [id, filters] of subs)
      if (filters.some((f) => matchesActFilter(event, f))) {
        send(socket, ['EVENT', id, event]);
        if (filters.some((f) => f.ids?.includes(event.id)) && !waitingForBody(filters))
          send(socket, ['EOSE', id]);
      }
}
let browser;
try {
  if (shots) mkdirSync(shots, { recursive: true });
  browser = await chromium.launch({
    executablePath: process.env.LKJSTR_CHROME || undefined,
    args: [
      '--no-sandbox',
      '--disable-background-networking',
      '--no-proxy-server',
      '--host-resolver-rules=MAP zap.fixture.invalid 127.0.0.1:' +
        tlsPort +
        ', MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  for (const [width, height, theme] of [
    [390, 844, 'light'],
    [390, 844, 'dark'],
    [1440, 900, 'light'],
    [1440, 900, 'dark'],
  ]) {
    for (const type of ['reaction', 'repost', 'zap']) {
      if (process.env.ACT_QUOTE_TYPE && process.env.ACT_QUOTE_TYPE !== type) continue;
      held.clear();
      held.add(delayed.id);
      held.add(muted.id);
      activeKind = { reaction: 7, repost: 6, zap: 9735 }[type];
      const context = await browser.newContext({
        viewport: { width, height },
        colorScheme: theme,
        locale: 'en-US',
        serviceWorkers: 'block',
        hasTouch: width === 390,
        ignoreHTTPSErrors: true,
      });
      try {
        await context.routeWebSocket('**/*', (s) =>
          s.url().startsWith(relayUrl + '/') || s.url() === relayUrl
            ? s.connectToServer()
            : s.close(),
        );
        await context.route('**/*', (r) => {
          const origin = new URL(r.request().url()).origin;
          return origin === base || origin === providerOrigin ? r.continue() : r.abort();
        });
        const errors = [];
        await installExtension(context, relayUrl, pub(2), errors);
        await context.addInitScript(
          ({ theme }) => {
            if (location.protocol !== 'http:') return;
            localStorage.setItem('lkjstr:migration', JSON.stringify('owner-audit-1'));
            localStorage.setItem(
              'lkjstr:settings',
              JSON.stringify({ theme, language: 'en', relaySync: false }),
            );
            localStorage.setItem(
              'lkjstr:layout:main',
              JSON.stringify({
                type: 'pane',
                id: 'main',
                tabs: ['notifications', 'home', 'settings'],
                active: 'settings',
              }),
            );
            localStorage.setItem(
              'lkjstr:layout:guest',
              JSON.stringify({ type: 'pane', id: 'guest', tabs: ['global'], active: 'global' }),
            );
            window.SharedWorker = undefined;
          },
          { theme },
        );
        const page = await context.newPage();
        const providerEvidence = [];
        page.on('requestfailed', (request) => {
          if (new URL(request.url()).origin === providerOrigin)
            providerEvidence.push(request.failure()?.errorText);
        });
        page.on('response', (response) => {
          if (new URL(response.url()).origin === providerOrigin)
            providerEvidence.push(response.status());
        });
        page.setDefaultTimeout(30000);
        await page.goto(base);
        await page.locator('.acct.out').click();
        await page.locator('.view[data-kind="account"]:visible [data-f="extension"]').click();
        await page.locator('.acct:not(.out)').waitFor();
        await page.locator('.tab[data-view^="settings"]').first().click();
        // Identify the signed public mute by pubkey while the profile name is still loading.
        await page
          .locator(
            '.view[data-kind="settings"]:visible [data-group="person"] .mrow[data-visibility="public"]',
          )
          .locator(`[data-face="${muted.pubkey}"]`)
          .waitFor();
        release(muted);
        await page.locator('.tab[data-view^="notifications"]').first().click();
        const view = page.locator('.view[data-kind="notifications"]:visible');
        const find = (name) =>
          view.locator('[data-key=' + JSON.stringify(ids.get(name)[type]) + ']');
        const capture = async (name, row) => {
          if (!shots) return;
          const path =
            shots +
            '/' +
            [before ? 'before' : 'after', width, theme, type, name].join('-') +
            '.png';
          // Live engine patches may replace the entire row between screenshot's
          // stability check and capture. Re-resolve only on that transient race.
          for (let attempt = 0; ; attempt++) {
            try {
              await row.screenshot({ path, timeout: 10000, animations: 'disabled' });
              return;
            } catch (error) {
              if (attempt >= 7 || !/not attached|detached|not stable/i.test(String(error)))
                throw error;
              await page.waitForTimeout(200);
            }
          }
        };
        const locate = async (name) => {
          const row = find(name);
          try {
            await row.waitFor({ timeout: 30000 });
          } catch (error) {
            const keys = await view
              .locator('[data-key]')
              .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-key')));
            throw new Error(
              `${type}/${name}: missing notification; keys=${JSON.stringify(keys)}; ` +
                `provider=${JSON.stringify(providerEvidence)}; errors=${JSON.stringify(errors)}`,
              { cause: error },
            );
          }
          return row;
        };
        const pending = await locate('loading');
        let loadingHeight;
        if (!before) {
          loadingHeight = await pending
            .locator('.quote.qloading')
            .evaluate((el) => el.getBoundingClientRect().height);
        } else if (type !== 'zap') assert.equal(await pending.locator('.quote').count(), 0);
        await capture('loading', pending);
        release(delayed);
        for (const name of ['text', 'pure', 'loading', 'missing', 'cw', 'muted', 'deep']) {
          const row = await locate(name);
          if (!before) {
            const card = row.locator('.quote');
            await card.waitFor();
            if (name === 'missing')
              await card.getByText('The quoted note was not found.').waitFor();
            else if (name === 'muted') {
              await card
                .filter({ hasText: /^(From someone|A note by someone) you muted\.$/ })
                .waitFor();
              assert(!(await row.textContent()).includes('Muted private body'));
            } else if (name === 'cw') {
              await card.locator('.cw').waitFor();
              assert.equal(await card.locator('.qtext').count(), 0);
            } else {
              const expected =
                name === 'loading'
                  ? 'Delayed original body'
                  : name === 'deep'
                    ? 'Intermediate quote body'
                    : 'Original post body';
              await card.locator('.qtext').getByText(expected).waitFor();
            }
            assert.equal(await card.count(), 1);
            if (name === 'deep') await card.locator('.cline.c-cut').waitFor();
            assert.equal(await row.locator('.nsrc').count(), 1);
            assert.equal(await row.locator('.nsrc-line .excerpt').count(), 0);
            if (type === 'repost') {
              assert.equal(await row.locator('.nfaces .actx').count(), 1);
              assert.equal(await row.locator('.nsrc .rline, .nsrc .actx-line').count(), 0);
              assert.equal(await row.locator('.nsrc .acts').count(), 1);
            }
            if (name === 'loading') {
              const loadedHeight = await card.evaluate((el) => el.getBoundingClientRect().height);
              assert(
                Math.abs(loadingHeight - loadedHeight) <= 1,
                `${type} ${width} ${theme}: quote loading ${loadingHeight}px, loaded ${loadedHeight}px`,
              );
              console.log('quote heights (px)', width, theme, type, loadingHeight, loadedHeight);
            }
            const dimensions = await row.evaluate((el) => {
              const a = el.querySelector('.nsrc').getBoundingClientRect();
              const b = el.querySelector('.quote').getBoundingClientRect();
              return b.left >= a.left - 1 && b.right <= a.right + 1 && b.bottom <= a.bottom + 1;
            });
            assert(dimensions, 'excerpt and quote alignment');
          } else if (type !== 'zap') assert.equal(await row.locator('.quote').count(), 0);
          await capture(name === 'loading' ? 'loaded' : name, row);
        }
        if (type === 'reaction') {
          const quoteNotification = view.locator(`[data-key="${quoteNews.id}"]`);
          await quoteNotification.locator('.quote .qtext').getByText('Text quote target').waitFor();
          await capture('quote-notification', quoteNotification);
          await page.locator('.tab[data-view^="home"]').first().click();
          const timelineQuote = page.locator(
            `.view[data-kind="home"]:visible [data-key="${cases[0][1].id}"]`,
          );
          await timelineQuote.locator('.quote .qtext').getByText('Original post body').waitFor();
          await capture('timeline-quote', timelineQuote);
        }
        assert.equal(errors.length, 0, JSON.stringify(errors));
        console.log('ok act quote', before ? 'before' : 'after', width, theme, type);
      } finally {
        await context.close();
      }
    }
  }
  assert.equal(publicationCount, 0);
} finally {
  await browser?.close();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  app.close();
  provider.close();
  native.stdin.end();
  native.kill();
}
