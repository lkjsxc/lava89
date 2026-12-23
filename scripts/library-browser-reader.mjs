// Run with a separate Vite entry so a working full engine cannot mask missing reader assets.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { chromium, webkit } from 'playwright-core';
import { actor, relay } from './library-browser-relay.mjs';

const app = process.argv[2];
const pkg = join(app, 'node_modules/lava89lib');
const assets = join(app, 'dist/assets');
const wasm = readdirSync(assets).filter(file => file.endsWith('.wasm'));
assert.equal(wasm.length, 1);
const bytes = readFileSync(join(assets, wasm[0]));
assert(bytes.equals(readFileSync(join(pkg, 'read/lava89_engine_bg.wasm'))));
assert(gzipSync(bytes).length < gzipSync(readFileSync(join(pkg, 'lava89_engine_bg.wasm'))).length);
const { preview } = await import(pathToFileURL(join(app, 'node_modules/vite/dist/node/index.js')));
const served = await preview({ root: app, preview: { host: '127.0.0.1', port: 0 }, configFile: join(app, 'vite.config.js') });
const base = 'http://127.0.0.1:' + served.httpServer.address().port;
const author = actor();
const sign = (kind, content) => author.sign({ kind, content, tags: [], created_at: 1700000000 });
const profile = sign(0, '{"name":"reader"}'), note = sign(1, 'stored'), live = sign(1, 'live');
const wrongId = { ...sign(1, 'original'), content: 'edited' };
const wrongSig = { ...sign(1, 'bad signature'), sig: note.sig };

try {
  for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
    const browser = await engine.launch();
    const origin = await relay([wrongId, wrongSig, profile, note, note]);
    try {
      const page = await browser.newPage();
      await page.goto(base);
      await page.waitForFunction(() => !!window.createClient);
      const result = await page.evaluate(async ({ url, pubkey }) => {
        const storage = { namespace: 'read' };
        const c = window.createClient({ relays: [url], storage });
        window.events = [];
        window.reader = c;
        const complete = await new Promise((resolve, reject) => {
          window.sub = c.subscribe([{ kinds: [0], authors: [pubkey] }, { kinds: [1], authors: [pubkey] }], {
            onEvent: e => events.push(e), onEose: r => resolve(r.complete), onError: reject,
          });
        });
        return { publish: 'publish' in c, complete, events };
      }, { url: origin.url, pubkey: author.pubkey });
      assert.deepEqual(result, { publish: false, complete: true, events: [profile, note] });
      origin.disconnect();
      for (let i = 0; i < 120 && origin.connections(); i++) await new Promise(done => setTimeout(done, 25));
      assert.equal(origin.connections(), 0);
      for (let i = 0; i < 120 && !origin.activeReads(); i++) await new Promise(done => setTimeout(done, 50));
      assert.equal(origin.activeReads(), 1);
      origin.add(live);
      await page.waitForFunction(id => events.some(e => e.id === id), live.id);
      const cached = await page.evaluate(async () => {
        sub.close();
        await reader.close();
        const offline = window.createClient({ relays: [], storage: { namespace: 'read' } });
        try { return (await offline.query({ kinds: [0, 1] })).map(e => e.id).sort(); }
        finally { await offline.close(); }
      });
      assert.deepEqual(cached, [profile.id, note.id, live.id].sort());
      const uncached = await page.evaluate(async ({ url, id }) => {
        const c = window.createClient({ relays: [url], budgets: { cacheBytes: 0 } });
        try {
          const online = await c.query({ ids: [id] });
          await c.setRelays([]);
          return [online, await c.query({ ids: [id] })];
        } finally { await c.close(); }
      }, { url: origin.url, id: note.id });
      assert.deepEqual(uncached, [[note], []]);
      assert.deepEqual(origin.published, []);
      console.log('ok lava89lib/read', name, 'profile, note, ID, signature, dedup, reconnect, live, cache on/off');
    } finally {
      await browser.close();
      await origin.close();
    }
  }
} finally {
  await served.httpServer.close();
}
