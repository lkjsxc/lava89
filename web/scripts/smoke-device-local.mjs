// Two independent browser profiles on one disposable account and loopback relay.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import bundle from 'playwright-core/lib/utilsBundle';
import { browserTmp } from './browser-tmp.ts';
import { bech32 } from './smoke-visitors.mjs';
import { fixtureCrypto, fixtureSign } from './sync-extension-fixture.mjs';

const mode = process.argv.includes('--hidden') ? 'hidden' : 'visible';
const baseline = process.argv.includes('--baseline');
const root = resolve(new URL('../../', import.meta.url).pathname);
process.chdir(root);
process.env.TMPDIR = browserTmp(resolve(root, 'tmp/device-local-browser'));
const secret = randomBytes(32);
const pubkey = Buffer.from(schnorr.getPublicKey(secret)).toString('hex');
const nsec = bech32('nsec', secret.toString('hex'));
const now = Math.floor(Date.now() / 1000);
const notes = Array.from({ length: 64 }, (_, i) =>
  fixtureSign(secret, {
    pubkey,
    kind: 1,
    created_at: now - 120 - i * 60,
    tags: [],
    content: ('Disposable note ' + i + ': text to keep a populated reading window. ').repeat(5),
  }),
);
const server = createServer();
const ws = new bundle.wsServer({ server });
const records = new Map();
const sockets = new Set();
const writes = [];
let reads = 0;
let closes = 0;
const match = (event, f) =>
  (!f.ids || f.ids.includes(event.id)) &&
  (!f.kinds || f.kinds.includes(event.kind)) &&
  (!f.authors || f.authors.includes(event.pubkey)) &&
  (!f.since || event.created_at >= f.since) &&
  (!f.until || event.created_at <= f.until) &&
  Object.entries(f).every(
    ([k, v]) =>
      !k.startsWith('#') || event.tags.some((tag) => tag[0] === k.slice(1) && v.includes(tag[1])),
  );
ws.on('connection', (socket) => {
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
  socket.on('message', (raw) => {
    const [type, id, ...filters] = JSON.parse(String(raw));
    if (type === 'REQ') {
      if (id === 'lava89-sync') reads++;
      const events = id === 'lava89-sync' ? [...records.values()] : notes;
      for (const event of events)
        if (filters.some((f) => match(event, f))) socket.send(JSON.stringify(['EVENT', id, event]));
      socket.send(JSON.stringify(['EOSE', id]));
    } else if (type === 'CLOSE' && id === 'lava89-sync') closes++;
    else if (type === 'EVENT') {
      if (id.kind === 30078) {
        writes.push(id);
        records.set(id.tags[0][1], id);
      }
      socket.send(JSON.stringify(['OK', id.id, true, 'stored']));
    }
  });
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const relay = 'ws://127.0.0.1:' + server.address().port;
const app = spawn(
  process.execPath,
  [
    'web/scripts/serve.ts',
    '--dist=' + (process.env.DEVICE_LOCAL_DIST ?? resolve(root, 'dist')),
    '--port=0',
    '--test-relay=' + relay,
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);
app.stderr.resume();
let browser;
const contexts = [];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const wait = async (fn, why) => {
  for (let i = 0; i < 250; i++) {
    if (fn()) return;
    await sleep(40);
  }
  throw new Error(why);
};
const pane = (id, tabs, active, zoom) => ({
  type: 'pane',
  id,
  tabs,
  active,
  ...(zoom ? { zoom } : {}),
});
const layout = (active) => ({
  type: 'split',
  id: 'root',
  dir: 'row',
  sizes: active ? [0.72, 0.28] : [0.3, 0.7],
  children: [
    pane('read', ['global', 'bookmarks', 'docs'], 'global', active ? 'max' : undefined),
    pane('other', ['account', 'settings'], active ? 'settings' : 'account'),
  ],
});
const tab = (page, name) => page.locator('.tab[data-view="' + name + '"]');
const feed = (page) => page.locator('.view[data-kind="global"]:visible');
const hidden = (page, value) =>
  page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);
const wake = async (page) => {
  await hidden(page, 'hidden');
  await page.clock.fastForward(600_100);
  await hidden(page, 'visible');
};
const state = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('.view[data-kind="global"]');
    const visible = el && el.getBoundingClientRect().height > 0;
    const top = el?.getBoundingClientRect().top ?? 0;
    const row =
      visible &&
      [...el.querySelectorAll('[data-key]')].find((e) => e.getBoundingClientRect().bottom > top);
    return {
      layout: JSON.parse(localStorage.getItem('lkjstr:layout:main') ?? 'null'),
      active: [...document.querySelectorAll('.tab.active')].map((el) => el.dataset.view),
      focus: document.querySelector('.pane.cur')?.dataset.pane ?? null,
      scroll: visible ? el.scrollTop : null,
      anchor: row ? row.dataset.key : null,
      offset: row ? row.getBoundingClientRect().top - top : null,
      rows: visible ? el.querySelectorAll('[data-key]').length : 0,
      draft: localStorage.getItem('lkjstr:view:main1:compose'),
    };
  });
try {
  const base = await Promise.race([
    once(app.stdout, 'data').then(([data]) => String(data).trim()),
    once(app, 'exit').then(() => {
      throw new Error('app exited');
    }),
  ]);
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      process.env.HOME + '/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome',
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  async function device(active) {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 850 },
      locale: 'en-US',
    });
    contexts.push(ctx);
    await ctx.route('**/*', (route) =>
      route
        .request()
        .url()
        .startsWith(base + '/')
        ? route.continue()
        : route.abort(),
    );
    await ctx.addInitScript(
      ({ relay, pubkey, layout, active }) => {
        if (window !== window.top) return;
        const put = (key, value) => {
          if (!localStorage.getItem('lkjstr:' + key))
            localStorage.setItem('lkjstr:' + key, JSON.stringify(value));
        };
        put('migration', 'owner-audit-1');
        put('layout:guest', { type: 'pane', id: 'guest', tabs: ['account'], active: 'account' });
        put('layout:main', layout);
        put('settings', { language: 'en', relaySync: true });
        put('view:main1:compose', { text: active ? 'active draft' : 'idle draft' });
        const relays = [{ url: relay, read: true, write: true, search: true }];
        put('relays:', relays);
        put('relays:' + pubkey, relays);
      },
      { relay, pubkey, layout: layout(active), active },
    );
    const page = await ctx.newPage();
    await page.goto(base);
    const field = page.locator('.view[data-kind="account"]:visible input[type="password"]').first();
    await field.fill(nsec);
    await field.press('Enter');
    await page.locator('.acct:not(.out)').waitFor();
    await tab(page, 'global').waitFor();
    return page;
  }
  const active = await device(true);
  await wait(() => reads === 1 && closes === 1, 'active initial sync');
  const idle = await device(false);
  await wait(() => reads === 2 && closes === 2, 'idle initial sync');
  await feed(active).locator('[data-key]').nth(10).waitFor();
  await feed(idle).locator('[data-key]').nth(10).waitFor();
  await tab(active, 'global').click();
  await feed(active).evaluate((el) => {
    el.scrollTop = Math.min(el.scrollHeight - el.clientHeight, 900);
  });
  await sleep(650);
  const before = await state(active);
  assert.ok(before.scroll > 0 && before.anchor && before.rows >= 11, JSON.stringify(before));
  assert.equal(before.focus, 'read');
  assert.equal(before.layout.children[0].zoom, 'max');
  console.log(JSON.stringify({ mode, stage: 'before', ...before }));
  await active.clock.install({ time: Date.now() - 120_000 });
  await idle.clock.install({ time: Date.now() - 90_000 });
  await tab(idle, 'bookmarks').click();
  if (!baseline) {
    await idle.clock.fastForward(60_100);
    await sleep(500);
  }
  const presentationWrites = writes.length;
  // A real structural change must still propagate, even while reading the same tile.
  await tab(idle, 'docs').click({ button: 'middle' });
  await tab(idle, 'docs').waitFor({ state: 'detached' });
  if (mode === 'hidden') {
    // Maximize sits second in the tile menu, after New tab.
    await idle.locator('[data-pane="other"] > .strip > button.icon').first().click();
    await idle.locator('.menu button').nth(1).click();
    await hidden(idle, 'hidden');
  }
  await idle.clock.fastForward(60_100);
  await wait(() => writes.length > presentationWrites, 'structural edit did not publish');
  const published = JSON.parse(fixtureCrypto(secret, 'decrypt', pubkey, writes.at(-1).content))
    .layouts[0];
  await wake(active);
  await wait(() => reads === 3 && closes === 3, 'active resume sync');
  await active.clock.runFor(700);
  await sleep(600);
  const after = await state(active);
  console.log(
    JSON.stringify({
      mode,
      stage: 'after',
      ...after,
      presentationWrites,
      writes: writes.length,
      published,
    }),
  );
  assert.ok(!after.layout.children[0].tabs.includes('docs'), 'structure did not sync');
  const disturbances = {
    selection: after.layout.children[0].active !== before.layout.children[0].active,
    maximize: after.layout.children[0].zoom !== before.layout.children[0].zoom,
    focus: after.focus !== before.focus,
    anchor:
      after.anchor !== before.anchor ||
      after.offset !== before.offset ||
      after.scroll !== before.scroll,
    size: JSON.stringify(after.layout.sizes) !== JSON.stringify(before.layout.sizes),
  };
  console.log(JSON.stringify({ mode, disturbances }));
  if (baseline) {
    assert.ok(
      disturbances.selection && disturbances.maximize && disturbances.anchor && disturbances.size,
    );
  } else {
    assert.equal(presentationWrites, 0);
    assert.equal(writes.length, 1);
    assert.deepEqual(disturbances, {
      selection: false,
      maximize: false,
      focus: false,
      anchor: false,
      size: false,
    });
    assert.equal(after.draft, before.draft);
    assert.deepEqual(published.sizes, [0.3, 0.7]);
    assert.equal(published.children[0].active, 'global');
    assert.ok(published.children.every((p) => !p.zoom));
    await active.reload();
    await active.locator('.acct:not(.out)').waitFor();
    await feed(active).locator('[data-key]').nth(10).waitFor();
    await active.clock.runFor(700);
    await sleep(700);
    const reopened = await state(active);
    console.log(JSON.stringify({ mode, stage: 'reload', ...reopened }));
    assert.deepEqual(reopened.layout, after.layout);
    assert.equal(reopened.focus, before.focus);
    assert.equal(reopened.anchor, before.anchor);
    assert.equal(reopened.draft, before.draft);
    assert.equal(writes.length, 1, 'reload echoed an edit');
  }
  console.log(
    'ok device local ' +
      mode +
      (baseline ? ' baseline disturbed' : ' structure converged, presentation retained'),
  );
} finally {
  secret.fill(0);
  for (const ctx of contexts) await ctx.close().catch(() => {});
  await browser?.close();
  app.kill();
  for (const socket of sockets) socket.terminate();
  ws.close();
  await new Promise((done) => server.close(done));
}
