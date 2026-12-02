// Production Worker and actual Activity view. All signed events and relay traffic are owned loopback fixtures.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { matchesActFilter } from '../../scripts/engine-acts-relay.mjs';

const now = Math.floor(Date.now() / 1000);
const pub = (seed) => Buffer.from(schnorr.getPublicKey(Buffer.alloc(32, seed))).toString('hex');
function event(seed, kind, tags, content, age) {
  const pubkey = pub(seed),
    created_at = now - age;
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
const actorA = pub(2),
  actorB = pub(3),
  reader = pub(1);
const notes = Array.from({ length: 205 }, (_, i) =>
  event(4, 1, [], `Activity fixture ${i}`, 14 * 86400 + i),
);
const acts = notes.map((n, i) =>
  event(
    2,
    7,
    [
      ['e', n.id],
      ['p', n.pubkey],
    ],
    i === 0 ? '⭐' : '+',
    i < 201 ? 10 + i * 500 : 9 * 86400 + i,
  ),
);
const repost = event(
  2,
  16,
  [
    ['e', acts[0].id],
    ['p', acts[0].pubkey],
    ['k', '7'],
  ],
  '',
  5,
);
const olderActor = event(
  3,
  7,
  [
    ['e', notes[0].id],
    ['p', notes[0].pubkey],
  ],
  '+',
  12 * 86400,
);
const contact = event(
  1,
  3,
  [
    ['p', actorA],
    ['p', actorB],
  ],
  '',
  1,
);
const catalog = [...notes, ...acts, repost, olderActor, contact].sort(
  (a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id),
);
const requests = [];
const relay = createServer((_req, res) => {
  res.setHeader('Content-Type', 'application/nostr+json');
  res.end(JSON.stringify({ limitation: { max_limit: 200 } }));
});
const ws = new WebSocketServer({ server: relay });
let forbidden = 0;
ws.on('connection', (socket) =>
  socket.on('message', (raw) => {
    const [kind, id, ...filters] = JSON.parse(String(raw));
    if (kind === 'CLOSE') {
      for (const r of requests) if (r.socket === socket && r.id === id) r.closed = true;
      return;
    }
    if (kind !== 'REQ' || requests.length >= 180) {
      forbidden++;
      socket.close();
      return;
    }
    requests.push({ socket, id, filters, closed: false });
    const sent = new Set();
    for (const f of filters)
      for (const e of catalog.filter((e) => matchesActFilter(e, f)).slice(0, f.limit ?? 200)) {
        if (sent.has(e.id)) continue;
        sent.add(e.id);
        socket.send(JSON.stringify(['EVENT', id, e]));
      }
    socket.send(JSON.stringify(['EOSE', id]));
  }),
);
let browser, server;
try {
  relay.listen(0, '127.0.0.1');
  await once(relay, 'listening');
  const relayUrl = `ws://127.0.0.1:${relay.address().port}`;
  server = spawn(
    process.execPath,
    ['web/scripts/serve.ts', '--port=0', `--test-relay=${relayUrl}`],
    { stdio: 'pipe' },
  );
  const base = await new Promise((resolve, reject) => {
    server.stdout.once('data', (d) => resolve(String(d).trim()));
    server.once('error', reject);
    server.once('exit', (code) => reject(new Error(`serve exited ${code}`)));
  });
  browser = await chromium.launch({
    args: ['--no-sandbox'],
    ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
  });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  await ctx.route('**/*', (r) =>
    r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
  );
  await ctx.routeWebSocket('**/*', (s) =>
    s.url() === relayUrl || s.url() === `${relayUrl}/` ? s.connectToServer() : s.close(),
  );
  await ctx.addInitScript(
    ({ reader, relayUrl }) => {
      const layout = JSON.stringify({
        type: 'pane',
        id: 'activity-real',
        tabs: ['activity'],
        active: 'activity',
      });
      for (const kind of ['guest', 'main']) localStorage.setItem(`lkjstr:layout:${kind}`, layout);
      localStorage.setItem('lkjstr:migration', JSON.stringify('owner-audit-1'));
      for (const key of ['', reader])
        localStorage.setItem(
          `lkjstr:relays:${key}`,
          JSON.stringify([{ url: relayUrl, read: true, write: false, search: false }]),
        );
      window.nostr = {
        getPublicKey: async () => reader,
        signEvent: async () => {
          throw Error('fixture is read only');
        },
      };
    },
    { reader, relayUrl },
  );
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await page.locator('.acct.out').click();
  await page.locator('.view[data-kind="account"]:visible [data-f="extension"]').click();
  await page.locator('.acct:not(.out)').waitFor({ timeout: 30000 });
  // The account tab may remain selected after the layout switch.
  const activityTab = page.locator('.tab[data-view^="activity"]').first();
  await activityTab.click();
  const view = page.locator('.view[data-kind="activity"]:visible');
  await view.locator('.actrow').first().waitFor({ timeout: 60000 });
  await view.locator('.time-rail').waitFor({ state: 'visible' });
  const first = view.locator(`.actrow[data-note="${notes[0].id}"]`);
  await first.waitFor();
  const direct = first.locator(`[data-context-id="${acts[0].id}"][data-context-state="ok"]`);
  await direct.locator(`[data-act="${acts[0].id}"]`).first().waitFor();
  await direct.locator(`[data-context-id="${notes[0].id}"][data-context-state="cut"]`).waitFor();
  await first.locator(`.actwho [data-act="${repost.id}"]`).first().waitFor();
  const firstTitle = await first.locator('.actline').getAttribute('title');
  assert(!firstTitle.includes('other'), 'old actor was unexpectedly present before paging');
  let older = false;
  for (let i = 0; i < 200; i++) {
    await view.evaluate((el) => el.scrollBy(0, el.clientHeight * 2));
    await page.waitForTimeout(150);
    const times = await view
      .locator('.actrow')
      .evaluateAll((nodes) => nodes.map((n) => Number(n.dataset.at)));
    if (times.some((t) => t < (now - 7 * 86400) * 1000)) {
      older = true;
      break;
    }
  }
  assert(older, 'scroll never reached activity older than seven days');
  const rows = await view
    .locator('.actrow')
    .evaluateAll((nodes) => nodes.map((n) => ({ key: n.dataset.key, at: Number(n.dataset.at) })));
  assert.equal(rows.length, new Set(rows.map((r) => r.key)).size, 'duplicate target group');
  assert(
    rows.every((r, i) => i === 0 || rows[i - 1].at >= r.at),
    'newest first',
  );
  // Scrub back to the top, and confirm the older actor joined the original group.
  const rail = view.locator('.time-rail');
  const box = await rail.boundingBox();
  const oldScroll = await view.evaluate((el) => el.scrollTop);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.02);
  await page.waitForTimeout(500);
  assert.notEqual(await view.evaluate((el) => el.scrollTop), oldScroll, 'rail did not seek');
  await view.evaluate((el) => (el.scrollTop = 0));
  await first.waitFor();
  await page.waitForFunction(
    (id) => document.querySelector(`.actrow[data-note="${id}"] .actline`)?.title.includes('other'),
    notes[0].id,
    { timeout: 15000 },
  );
  const activityReads = requests.filter((r) =>
    r.filters.some(
      (f) =>
        f.kinds?.includes(7) &&
        f.kinds?.includes(16) &&
        f.authors?.includes(actorA) &&
        f.until !== undefined,
    ),
  );
  assert(
    activityReads.length >= 2 && activityReads.length <= 12,
    `activity REQ count ${activityReads.length}`,
  );
  const bounds = activityReads
    .flatMap((r) => r.filters)
    .filter((f) => f.authors?.includes(actorA) && f.kinds?.includes(7));
  assert(
    bounds.every((f) => f.limit <= 200 && f.since === undefined && f.authors.length <= 400),
    'unbounded or date-limited selector',
  );
  assert(new Set(bounds.map((f) => f.until)).size >= 2, 'no descending relay cursor');
  await page.waitForTimeout(500);
  assert(
    activityReads.every((r) => r.closed),
    'activity REQ left open',
  );
  assert.equal(forbidden, 0);
  assert.deepEqual(errors, []);
  console.log(
    'ok real activity timeline: activity REQ=' +
      activityReads.length +
      ', all REQ=' +
      requests.length +
      ', old group joined, rail scrubbed',
  );
  await ctx.close();
} finally {
  await browser?.close();
  server?.kill();
  for (const socket of ws.clients) socket.terminate();
  await new Promise((resolve) => ws.close(resolve));
  await new Promise((resolve) => relay.close(resolve));
}
