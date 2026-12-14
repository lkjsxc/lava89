import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { startLoginLayoutRelay } from './login-layout-relay.mjs';
import { fixtureCrypto, fixtureSign, installSyncSigner } from './sync-extension-fixture.mjs';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const dist = process.env.LKJSTR_SMOKE_DIST ?? join(repo, 'dist');
const key = randomBytes(32);
const pubkey = Buffer.from(schnorr.getPublicKey(key)).toString('hex');
const tick = Math.floor(Date.now() / 1000) - 60;
const scopeOf = (width) => (width === 390 ? 'phone' : 'wide');
const tagOf = (width) => 'lava89:wm:' + scopeOf(width);
const tab = (id, ...tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
const split = (id, dir, sizes, ...children) => ({ type: 'split', id, dir, sizes, children });
const tree = (width, sizes) =>
  split(
    'owner-root',
    width === 390 ? 'col' : 'row',
    sizes[0],
    tab('owner-read', 'global', 'account'),
    split(
      'owner-inner',
      width === 390 ? 'row' : 'col',
      sizes[1],
      tab('owner-other', 'home'),
      tab('owner-info', 'docs', 'settings'),
    ),
  );
const wanted = (width) =>
  width === 390
    ? [
        [0.61, 0.39],
        [0.65, 0.35],
      ]
    : [
        [0.64, 0.36],
        [0.33, 0.67],
      ];
const local = [
  [0.51, 0.49],
  [0.55, 0.45],
];
const ratios = (layout) =>
  layout?.id === 'owner-root' ? [layout.sizes, layout.children[1].sizes] : null;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const relayRecord = (width, at, sizes) => {
  const record = { version: 1, layouts: [tree(width, sizes), ...Array(8).fill(null)] };
  return fixtureSign(key, {
    pubkey,
    kind: 30078,
    created_at: at,
    tags: [['d', tagOf(width)]],
    content: fixtureCrypto(key, 'encrypt', pubkey, JSON.stringify(record)),
  });
};
const fixture = await startLoginLayoutRelay();
const { relay, peers, reads, writes } = fixture;
const app = spawn(
  process.execPath,
  ['web/scripts/serve.ts', '--dist=' + dist, '--port=0', '--test-relay=' + relay],
  { cwd: repo, stdio: ['ignore', 'pipe', 'inherit'] },
);
const contextList = [];
const failures = [];
let browser;
async function waitFor(probe, label, timeout = 8_000) {
  const until = Date.now() + timeout;
  for (;;) {
    const result = await probe();
    if (result) return result;
    if (Date.now() > until) throw new Error(label);
    await delay(25);
  }
}
const loginView = '.view[data-kind="login"]:visible';
const accountView = '.view[data-kind="account"]:visible';
async function login(page) {
  if (!(await page.locator(loginView).count())) await page.locator('.acct.out').click();
  await page.locator(loginView + ' [data-f="extension"]').click();
  await page.locator('.acct:not(.out)').waitFor();
}
async function pageFor(width, name, { seed, on = true, delivery } = {}) {
  const path = '/' + name;
  if (delivery) peers.set(path, delivery);
  const context = await browser.newContext({
    viewport: { width, height: 850 },
    hasTouch: width === 390,
    serviceWorkers: 'block',
    colorScheme: 'light',
    locale: 'en-US',
  });
  contextList.push(context);
  await context.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(base + '/')
      ? route.continue()
      : route.abort(),
  );
  await installSyncSigner(context, key, pubkey, 'extension');
  await context.addInitScript(
    ({ pubkey, target, seed, on }) => {
      if (window !== top) return;
      const put = (label, value) => {
        const key = 'lkjstr:' + label;
        if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(value));
      };
      put('migration', 'owner-audit-1');
      put('layout:guest', {
        type: 'pane',
        id: 'owner-guest',
        tabs: ['account'],
        active: 'account',
      });
      if (seed) put('layout:main', seed);
      put('settings', { language: 'en', relaySync: on });
      const relays = [{ url: target, read: true, write: true, search: true }];
      put('relays:', relays);
      put('relays:' + pubkey, relays);
    },
    { pubkey, target: relay + path, seed, on },
  );
  const page = await context.newPage();
  page.setDefaultTimeout(9_000);
  page.on('pageerror', (error) => failures.push(name + ': ' + error.message));
  await page.goto(base);
  await login(page);
  return { context, page, path };
}
const layout = (page) =>
  page.evaluate(() => {
    const tree = JSON.parse(localStorage.getItem('lkjstr:layout:main') ?? 'null');
    const metaKey = Object.keys(localStorage).find((key) => key.includes(':lava89:wm:'));
    const meta = metaKey ? JSON.parse(localStorage.getItem(metaKey)) : null;
    const ratios = (node) =>
      node?.id === 'owner-root' ? [node.sizes, node.children[1].sizes] : null;
    const base = meta?.base ? JSON.parse(meta.base) : null;
    const pending = meta?.pending ? JSON.parse(meta.pending) : null;
    return {
      tree,
      revision: meta?.at ?? null,
      id: meta?.id?.slice(0, 12) ?? null,
      base: ratios(base?.layouts[0]),
      pending: ratios(pending?.layouts[0]),
    };
  });
async function loginChecks(width) {
  const expected = wanted(width);
  const latest = relayRecord(width, tick + 9, expected);
  const stale = relayRecord(width, tick + 3, [
    [0.3, 0.7],
    [0.24, 0.76],
  ]);
  const wrong = relayRecord(width === 390 ? 1440 : 390, tick + 12, [
    [0.82, 0.18],
    [0.78, 0.22],
  ]);
  for (const condition of ['slow', 'no-eose', 'opt-out', 'same-profile']) {
    const count = reads.length;
    const on = condition !== 'opt-out';
    const retained = condition === 'same-profile';
    const now = Date.now();
    const { page, path, context } = await pageFor(width, width + '-' + condition, {
      on,
      seed: retained || !on ? tree(width, local) : undefined,
      delivery: {
        events: [latest, wrong, stale],
        delay: condition === 'slow' ? 450 : 0,
        noEose: condition === 'no-eose',
      },
    });
    if (on)
      await waitFor(
        () => reads.slice(count).find(({ path: peer, closed }) => peer === path && closed),
        condition + ' read did not finish',
      );
    await delay(650);
    const result = await layout(page);
    let relogged;
    if (retained) {
      await page.locator('.tab[data-view="account"]').first().click();
      await page.locator(accountView + ' .arow.on [data-f="remove"]').click();
      await page.locator('.acct.out').waitFor();
      const start = reads.length;
      await login(page);
      await waitFor(
        () => reads.slice(start).find(({ path: peer, closed }) => peer === path && closed),
        're-login read did not finish',
      );
      await delay(650);
      relogged = ratios((await layout(page)).tree);
    }
    const got = ratios(result.tree);
    const pass =
      same(got, retained || !on ? local : expected) &&
      (!retained || same(relogged, local)) &&
      (!on || result.revision === latest.created_at) &&
      (!on
        ? reads.length === count
        : reads
            .slice(count)
            .every(
              (read) =>
                read.path === path &&
                read.tags.includes(tagOf(width)) &&
                !read.tags.includes(tagOf(width === 390 ? 1440 : 390)),
            )) &&
      !writes.some((w) => w.path === path);
    console.log(
      JSON.stringify({
        type: 'login',
        width,
        condition,
        got,
        expected,
        relogged,
        revision: result.revision,
        latest: latest.created_at,
        base: result.base,
        elapsed: Date.now() - now,
        reads: reads.length - count,
        pass,
      }),
    );
    if (!pass) failures.push('login ' + width + ' ' + condition);
    if (condition === 'no-eose') {
      const before = writes.length;
      await page.clock.install();
      const handle = page.locator('[data-split="owner-root"] > .handle');
      const box = await handle.boundingBox();
      assert.ok(box);
      const x = Math.round(box.x + box.width / 2);
      const y = Math.round(box.y + box.height / 2);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + (width === 1440 ? 30 : 0), y + (width === 390 ? -30 : 0));
      await page.mouse.up();
      assert.ok((await layout(page)).pending, 'resize should be staged during an incomplete read');
      await page.clock.fastForward(60_100);
      assert.equal(writes.length, before, 'incomplete read enabled a layout write');
    }
    await context.close();
  }
}
let base;
try {
  base = String(
    (
      await Promise.race([
        once(app.stdout, 'data'),
        once(app, 'exit').then(([code]) => {
          throw new Error('fixture app exited ' + code);
        }),
      ])
    )[0],
  ).trim();
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      join(process.env.HOME, '.cache/ms-playwright/chromium-1243/chrome-linux64/chrome'),
    args: [
      '--no-sandbox',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  for (const width of [390, 1440]) await loginChecks(width);
  if (failures.length) throw new Error(failures.join('\n'));
  console.log('ok login layout sizes at 390 and 1440 px');
} finally {
  for (const context of contextList) await context.close();
  await browser?.close();
  if (app.exitCode === null && app.signalCode === null) app.kill();
  fixture.close();
}
