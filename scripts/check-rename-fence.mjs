// Actual release WASM in two independently loaded graphs; all fixtures are local.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { build } from '../web/node_modules/esbuild/lib/main.js';
import { accountsBoot } from './engine-accounts-boot.mjs';

const lock = 'lava89-storage-authority-v1';
const marker = 'storage-authority-migrated-v1';
const { outputFiles } = await build({
  stdin: {
    contents: "export {nappletStorage} from './web/src/engine/napplet-storage.ts'; export {watchStorageMoved,pageStorageLease} from './web/src/engine/storage-authority.ts'; export {kv,setStorageWritable} from './web/src/shared/storage.ts';",
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'esm', write: false,
});
const assets = new Map(await Promise.all(['lava89_engine.js', 'lava89_engine_bg.wasm'].map(async name =>
  [name, await readFile('tmp/engine-dist/' + name)])));
const server = createServer((req, res) => {
  const name = new URL(req.url, 'http://owned').pathname.split('/').pop();
  if (name === 'worker.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(accountsBoot());
  if (name === 'napplet.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(outputFiles[0].contents);
  if (assets.has(name)) return res.writeHead(200, {
    'content-type': name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
  }).end(assets.get(name));
  return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Storage authority fixture</title>');
});
server.on('upgrade', (_request, socket) => socket.destroy());
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  browser = await chromium.launch();
  const context = await browser.newContext();
  const origin = 'http://127.0.0.1:' + server.address().port;
  await context.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
  async function boot(page, graph) {
    await page.goto(origin + '/' + graph + '/');
    return page.evaluate(async () => {
      const { nappletStorage, watchStorageMoved } = await import('./napplet.js');
      window.notices = 0;
      watchStorageMoved(() => { window.notices++; });
      const worker = new Worker('./worker.js', { type: 'module' });
      let serial = 0;
      const pending = new Map();
      window.add = () => new Promise(resolve => {
        const req = 'fixture-' + ++serial;
        pending.set(req, resolve);
        worker.postMessage({ t: 'act', req, action: { a: 'account.add', how: 'create' } });
      });
      const napplet = nappletStorage({ kind: 5129, id: 'fixture', hash: 'fixture' }, 'fixture');
      window.saveNapplet = value => napplet(
        { operation: 'set', scope: 'shared', key: 'fixture', value },
        new AbortController().signal,
      );
      return new Promise(resolve => {
        worker.onmessage = ({ data }) => {
          if (data.t === 'ready') resolve(data);
          if (data.t === 'result') {
            pending.get(data.req)?.(data.ok === true);
            pending.delete(data.req);
          }
        };
      });
    });
  }
  const first = await context.newPage();
  const second = await context.newPage();
  assert.equal((await boot(first, 'before')).accountError, undefined);
  assert.equal(await first.evaluate(() => add()), true);
  assert.equal((await boot(second, 'after')).accountError, undefined);
  assert.equal(await second.evaluate(() => add()), true);
  assert.deepEqual(await second.evaluate(() => saveNapplet('original')), {});
  // Read fixture contents in the page only. Return a comparison, never account bytes.
  await first.evaluate(async () => {
    window.readFixture = (name, store, key) => new Promise((resolve, reject) => {
      const open = indexedDB.open(name);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction(store), read = tx.objectStore(store).get(key);
        tx.oncomplete = () => { db.close(); resolve(read.result); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
    window.original = await readFixture('lkjstr-wasm', 'kv', 'engine-accounts');
    window.originalNapplet = await readFixture('lkjstr-napplets', 'napplets', JSON.stringify([5129, 'fixture', 'fixture']));
  });
  // The authority is held by a simulated next-version migration. Both old writers
  // must queue, then read the durable marker after acquisition, rather than write.
  await first.evaluate(async ({ lock, marker }) => {
    await new Promise(resolve => {
      navigator.locks.request(lock, async () => {
        await new Promise(release => { window.cutOver = release; resolve(); });
        await new Promise((resolve, reject) => {
          const open = indexedDB.open('lkjstr-wasm');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result, tx = db.transaction('kv', 'readwrite');
            tx.objectStore('kv').put('fixture-migrated', marker);
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onabort = () => { db.close(); reject(tx.error); };
          };
        });
      });
    });
  }, { lock, marker });
  await second.evaluate(() => {
    window.pendingAccount = add();
    window.pendingNapplet = saveNapplet('must-not-commit');
  });
  await first.waitForFunction(async lock => (await navigator.locks.query()).pending.filter(item => item.name === lock).length >= 2, lock);
  await first.evaluate(() => cutOver());
  assert.equal(await second.evaluate(() => pendingAccount), false);
  assert.deepEqual(await second.evaluate(() => pendingNapplet), { error: 'storage-unavailable' });
  await second.waitForFunction(() => notices === 1);
  assert.equal(await first.evaluate(async () => original === await readFixture('lkjstr-wasm', 'kv', 'engine-accounts')), true);
  assert.equal(await first.evaluate(async () => JSON.stringify(originalNapplet) === JSON.stringify(await readFixture(
    'lkjstr-napplets', 'napplets', JSON.stringify([5129, 'fixture', 'fixture']),
  ))), true);
  assert.equal(await first.evaluate(() => add()), false);
  assert.ok((await boot(second, 'reload')).accountError);
  await second.waitForFunction(() => notices === 1);
  assert.equal(await second.evaluate(() => add()), false);
  console.log('ok stable cross-graph account and napplet writer fence, mid-session marker and reload');
  const uiContext = await browser.newContext();
  const ui = await uiContext.newPage(), next = await uiContext.newPage();
  await ui.goto(origin + '/ui/');
  await next.goto(origin + '/next/');
  assert.equal(await ui.evaluate(async () => {
    const { pageStorageLease, kv, setStorageWritable } = await import('./napplet.js');
    const acquired = await pageStorageLease();
    setStorageWritable(acquired);
    return acquired && kv.persist('fixture', 'original');
  }), true);
  assert.equal(await next.evaluate(lock => navigator.locks.request(lock, { ifAvailable: true }, held => !!held), lock), false);
  await ui.close();
  await next.waitForFunction(async lock => !(await navigator.locks.query()).held.some(item => item.name === lock), lock);
  assert.equal(await next.evaluate(lock => navigator.locks.request(lock, { ifAvailable: true }, held => !!held), lock), true);
  assert.equal(await next.evaluate(() => localStorage.getItem('lkjstr:fixture')), '"original"');
  console.log('ok synchronous settings and draft writes retain a shared document lease');

  // A pre-fence connection intentionally does not acknowledge versionchange.
  // The next schema must wait until it closes; the cooperating worker closes.
  assert.equal((await boot(next, 'cooperating')).accountError, undefined);
  assert.equal(await next.evaluate(() => add()), true);
  const legacy = await uiContext.newPage();
  await legacy.goto(origin + '/legacy/');
  await legacy.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('lkjstr-wasm', 3);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { window.legacyDb = request.result; resolve(); };
  }));
  await next.evaluate(lock => {
    window.upgrade = navigator.locks.request(lock, () => new Promise((resolve, reject) => {
      const request = indexedDB.open('lkjstr-wasm', 4);
      request.onblocked = () => { window.upgradeBlocked = true; };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { request.result.close(); resolve(true); };
    }));
  }, lock);
  await next.waitForFunction(() => upgradeBlocked === true && notices === 1);
  await legacy.evaluate(() => legacyDb.close());
  assert.equal(await next.evaluate(() => upgrade), true);
  assert.equal(await next.evaluate(() => add()), false);
  assert.ok((await boot(next, 'after-schema')).accountError);
  console.log('ok schema upgrade waits for pre-fence connection and closes cooperating graph');
} finally {
  await browser?.close();
  server.close();
}
