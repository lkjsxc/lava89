// No public requests: Chromium sees the two actual HTTPS origins via the test route.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const root = new URL('../../dist/', import.meta.url).pathname;
const old = 'https://lkjstr.lkjsxc.com';
const next = 'https://lava89.lkjsxc.com';
const done = 'lava89:move-complete-v1';
const files = await readdir(root);
const move = await readFile(join(root, 'move.html'), 'utf8');
const script = move.match(/src="([^"]+)"/)?.[1];
assert(script && files.includes(script.slice(1)));
const chrome =
  process.env.LKJSTR_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const b = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
const errors = [];
async function context() {
  const ctx = await b.newContext({ locale: 'en-US', serviceWorkers: 'block' });
  ctx.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)));
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (![old, next].includes(url.origin)) return route.abort();
    if (
      url.pathname === '/seed' ||
      (url.origin === next &&
        url.pathname !== '/move.html' &&
        route.request().isNavigationRequest())
    ) {
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>test destination</title>',
      });
    }
    if (route.request().isNavigationRequest())
      return route.fulfill({ contentType: 'text/html', body: move });
    if (url.pathname === script)
      return route.fulfill({
        contentType: 'application/javascript',
        body: await readFile(join(root, script)),
      });
    if (url.pathname === '/icon.svg')
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: await readFile(join(root, 'icon.svg')),
      });
    return route.abort();
  });
  return ctx;
}
try {
  // Fresh profile, arbitrary path + query/hash; automatic and repeated redirect.
  {
    const ctx = await context();
    const p = await ctx.newPage();
    await p.goto(`${old}/n/test?source=one#fragment`);
    await p.waitForURL(`${next}/n/test?source=one#fragment`);
    await p.goto(`${old}/again`);
    await p.waitForURL(`${next}/again`);
    await ctx.close();
  }
  // Seeded local profile: a representative workspace and a synthetic private account record.
  {
    const ctx = await context();
    const p = await ctx.newPage();
    const values = {
      'lkjstr:layout:main': JSON.stringify({
        type: 'pane',
        id: 'seed',
        tabs: ['post'],
        active: 'post',
      }),
      'lkjstr:settings': JSON.stringify({ theme: 'dark', language: 'en' }),
      'lkjstr:saved-napplets': JSON.stringify([{ id: 'saved' }]),
      'lkjstr:view:seed:post': JSON.stringify({ drafts: { text: 'keep this draft' } }),
    };
    const secretMarker = 'synthetic-only-old-account-record';
    await p.goto(`${old}/seed`);
    await p.evaluate(
      async ({ values, secretMarker }) => {
        for (const [k, v] of Object.entries(values)) localStorage.setItem(k, v);
        localStorage.setItem('lkjstr:push:devices', '{"secret":"old-only"}');
        localStorage.setItem('lkjstr:view:private', '{"draft":"nostr+walletconnect://old-only"}');
        await new Promise((resolve, reject) => {
          const req = indexedDB.open('lkjstr-wasm', 3);
          req.onupgradeneeded = () => req.result.createObjectStore('kv');
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('kv', 'readwrite');
            tx.objectStore('kv').put(secretMarker, 'engine-accounts');
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onabort = () => reject(tx.error);
          };
        });
      },
      { values, secretMarker },
    );
    await p.goto(`${old}/share?text=hello#note`);
    const button = p.getByRole('button', { name: 'Move workspace and continue' });
    await button.waitFor();
    assert(await button.isDisabled());
    assert(await p.getByRole('link', { name: 'Open old workspace / back up key' }).isVisible());
    await p.getByRole('checkbox').check();
    await button.click();
    await p.waitForURL(`${next}/share?text=hello#note`);
    assert.deepEqual(
      await p.evaluate(
        (keys) => Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)])),
        Object.keys(values),
      ),
      values,
    );
    assert.equal(await p.evaluate(() => localStorage.getItem('lkjstr:push:devices')), null);
    assert.equal(await p.evaluate(() => localStorage.getItem('lkjstr:view:private')), null);
    assert.equal(await p.evaluate(async () => (await indexedDB.databases()).length), 0);
    await p.goto(`${old}/seed`);
    assert.equal(await p.evaluate((key) => localStorage.getItem(key), done), '1');
    assert.deepEqual(
      await p.evaluate(
        (keys) => Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)])),
        Object.keys(values),
      ),
      values,
    );
    assert.equal(
      await p.evaluate(
        async () =>
          new Promise((resolve, reject) => {
            const req = indexedDB.open('lkjstr-wasm', 3);
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
              const db = req.result;
              const tx = db.transaction('kv');
              const get = tx.objectStore('kv').get('engine-accounts');
              tx.oncomplete = () => {
                db.close();
                resolve(get.result);
              };
              tx.onabort = () => reject(tx.error);
            };
          }),
      ),
      secretMarker,
    );
    await p.goto(`${old}/again`);
    await p.waitForURL(`${next}/again`);
    await ctx.close();
  }
  // Existing destination state is not silently clobbered.
  {
    const ctx = await context();
    const p = await ctx.newPage();
    await p.goto(`${next}/seed`);
    await p.evaluate(() => localStorage.setItem('lkjstr:settings', '{"theme":"light"}'));
    await p.goto(`${old}/seed`);
    await p.evaluate(() => localStorage.setItem('lkjstr:settings', '{"theme":"dark"}'));
    await p.goto(`${old}/`);
    await p.getByRole('button', { name: 'Move workspace and continue' }).click();
    await p
      .getByText('The new address already has different workspace data.', { exact: false })
      .waitFor();
    assert.equal(await p.evaluate((key) => localStorage.getItem(key), done), null);
    await p.goto(`${next}/seed`);
    assert.equal(
      await p.evaluate(() => localStorage.getItem('lkjstr:settings')),
      '{"theme":"light"}',
    );
    await ctx.close();
  }
  assert.deepEqual(errors, []);
  console.log('ok move origins: empty, seeded workspace + retained key, conflict, repeat');
} finally {
  await b.close();
}
