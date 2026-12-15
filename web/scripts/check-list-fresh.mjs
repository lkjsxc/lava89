// A mute edit through the production Worker builds on the newest copy of the owner's mute list, also when only a
// slow relay holds it (Duet 52). Three disposable loopback relays on one origin, all write relays of the owner: /a
// and /b answer at once with the older list; /c holds a newer list another device published after this browser
// loaded, and answers the edit's first kind-10000 read only after 6 s, past the engine's read timeout, then the
// retry promptly. Two fast stale relays of three must not stand in for the third: built on their copy the edit
// drops a mute. Without the Worker's second preparation the edit is refused as stale-list.
// node web/scripts/check-list-fresh.mjs [--dist=DIR]   (DIR defaults to ../dist from build:real)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay, matchesRelayFilter } from '../../scripts/browser-relay.mjs';
import { act, begin, configure, pubkey, reader } from './cancel-window-fixture.mjs';
import { openContext } from './react-now-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const dist = process.argv.find((a) => a.startsWith('--dist='))?.slice(7) ?? join(repo, 'dist');
const [ada, bea, cam] = [3, 4, 5].map(pubkey);
const created = Math.floor(Date.now() / 1000) - 120;
const sign = (seed, kind, content, tags = [], advance = 0) => {
  const event = { pubkey: pubkey(seed), kind, content, tags, created_at: created + advance };
  const id = createHash('sha256')
    .update(JSON.stringify([0, event.pubkey, event.created_at, kind, tags, content]))
    .digest('hex');
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), Buffer.alloc(32, seed))).toString(
    'hex',
  );
  return { ...event, id, sig };
};

// /c answers an owner's mute-list read after a delay once `delaying` is set: 6 s the first time, then 300 ms.
let delaying = false;
const slowReads = [];
const instant = () => fakeRelay({ request: () => false });
const [a, b] = [instant(), instant()];
const c = fakeRelay({
  request(ws, sub, filters) {
    const mutes = filters.some((f) => f.kinds?.includes(10000) && f.authors?.includes(reader));
    if (!delaying || !mutes) return false;
    slowReads.push(Date.now());
    setTimeout(
      () => {
        for (const e of c.stored)
          if (filters.some((f) => matchesRelayFilter(e, f)))
            ws.send(JSON.stringify(['EVENT', sub, e]));
        ws.send(JSON.stringify(['EOSE', sub]));
      },
      slowReads.length === 1 ? 6000 : 300,
    );
    return true;
  },
});
const http = createServer((_req, response) => {
  response.setHeader('Content-Type', 'application/nostr+json');
  response.end(JSON.stringify({ limitation: { max_limit: 200 } }));
});
const sockets = new WebSocketServer({ server: http });
const paths = { '/a': a, '/b': b, '/c': c };
sockets.on('connection', (socket, request) => {
  const relay = paths[request.url];
  if (!relay) return socket.terminate();
  relay.route({
    send: (value) => socket.readyState === 1 && socket.send(value),
    isOpen: () => socket.readyState === 1,
    drop: () => socket.terminate(),
    onMessage: (listen) => socket.on('message', listen),
    onClose: (listen) => socket.on('close', listen),
  });
});
http.listen(0, '127.0.0.1');
await once(http, 'listening');
const origin = `ws://127.0.0.1:${http.address().port}`;
const urls = Object.keys(paths).map((path) => `${origin}${path}`);

const all = (event) => {
  for (const relay of [a, b, c]) relay.add(event);
};
for (const [seed, name] of [
  [1, 'Nora'],
  [3, 'Ada'],
  [4, 'Bea'],
  [5, 'Cam'],
])
  all(sign(seed, 0, JSON.stringify({ name })));
all(
  sign(
    1,
    10002,
    '',
    urls.map((url) => ['r', url]),
  ),
);
all(sign(1, 1, 'Nora wrote this note.', [], 5));
const older = sign(1, 10000, '', [['p', ada]], 10);
all(older);
// What another device published after this browser read the older list: on /c only, never pushed live.
const newer = sign(
  1,
  10000,
  '',
  [
    ['p', ada],
    ['p', bea],
  ],
  60,
);

const server = spawn(
  process.execPath,
  ['web/scripts/serve.ts', `--dist=${dist}`, '--port=0', `--test-relay=${origin}`],
  { cwd: repo, stdio: ['ignore', 'pipe', 'inherit'] },
);
const browser = await chromium.launch({
  args: ['--no-sandbox', '--disable-background-networking'],
  ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
});
const muted = (event) => event.tags.filter(([t]) => t === 'p').map(([, p]) => p);
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([data]) => String(data).trim()),
    once(server, 'exit').then(([code]) => {
      throw new Error(`fixture server exited with ${code}`);
    }),
  ]);
  const ctx = await openContext(browser, { width: 1440, theme: 'light', base, relayUrl: origin });
  await configure(ctx, urls[0], 1440);
  await ctx.addInitScript(
    ({ relays, owner }) => {
      for (const key of ['', owner])
        localStorage.setItem(
          `lkjstr:relays:${key}`,
          JSON.stringify(relays.map((url) => ({ url, read: true, write: true, search: false }))),
        );
    },
    { relays: urls, owner: reader },
  );
  const errors = [];
  const page = await begin(ctx, base);
  page.on('pageerror', (error) => errors.push(String(error)));
  // Let the account's own lists load from both relays: the older mute list is now held.
  await wait(6000);
  c.stored.push(newer);
  delaying = true;
  const before = [a, b, c].map((relay) => relay.published.length);
  const sent = Date.now();
  const result = await act(page, {
    a: 'mute',
    as: reader,
    target: { k: 'person', pubkey: cam },
    on: true,
  });
  const published = () =>
    [a, b, c]
      .flatMap((relay, i) => relay.published.slice(before[i]))
      .filter((e) => e.kind === 10000 && e.pubkey === reader);
  for (let i = 0; result.ok && i < 300 && !published().length; i++) await wait(100);
  const lists = published();
  const report = JSON.stringify({ result, slowReads: slowReads.length, lists: lists.map(muted) });
  assert.equal(result.ok, true, `mute refused: ${report}`);
  assert(
    slowReads.some((at) => at >= sent),
    `the edit never read /c: ${report}`,
  );
  assert(lists.length > 0, `no mute list published: ${report}`);
  for (const list of lists)
    assert.deepEqual(
      new Set(muted(list)),
      new Set([ada, bea, cam]),
      `a mute list was built on the older copy: ${report}`,
    );
  assert(
    lists.every((e) => e.created_at > newer.created_at),
    report,
  );
  assert.deepEqual(errors, []);
  console.log(
    `ok list fresh: mute built on /c's newer list, not /a and /b's older one, in ${Date.now() - sent} ms (${report})`,
  );
  await ctx.close();
} finally {
  await browser.close();
  server.kill();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  http.close();
}
