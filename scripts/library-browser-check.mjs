import { checkBudgets } from './library-browser-budgets.mjs';
import { checkConsent } from './library-browser-consent.mjs';
import { checkDetails } from "./library-browser-details.mjs";
import { checkFirstUse } from './library-browser-firstuse.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, webkit } from 'playwright-core';
import { actor, relay } from './library-browser-relay.mjs';
const app = process.argv[2];
const { preview } = await import(pathToFileURL(join(app, 'node_modules/vite/dist/node/index.js')));
const served = await preview({ root: app, preview: { host: '127.0.0.1', port: 0 }, configFile: join(app, 'vite.config.js') });
const base = 'http://127.0.0.1:' + served.httpServer.address().port;
const author = actor(), signer = actor();
const template = (content, kind = 1) => ({ kind, created_at: Math.floor(Date.now()/1000), tags: [['t','lib']], content });
const a = author.sign(template('A only')), b = author.sign(template('B only', 30023));
const live = author.sign(template('live'));
const recovered = author.sign(template('live after reconnect'));
const invalid = { ...author.sign(template('invalid')), content: 'tampered' };
const delay = ms => new Promise(r => setTimeout(r, ms));
async function until(test, description) {
  for (let i = 0; i < 150; i++) {
    if (await test()) return;
    await delay(50);
  }
  throw new Error('not settled: ' + description);
}
try {
  for (const [name, engine] of [['chromium',chromium],['webkit',webkit]]) {
    const first = await relay([a, invalid]), second = await relay([b], false);
    const browser = await engine.launch({ headless: true });
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(String(error)));
      await page.addInitScript(() => {
        const Native = globalThis.Worker;
        const workers = new Set(), timers = new Set();
        globalThis.Worker = class extends Native {
          constructor(...args) { super(...args); workers.add(this); }
          terminate() { workers.delete(this); super.terminate(); }
        };
        const set = globalThis.setTimeout, clear = globalThis.clearTimeout;
        globalThis.setTimeout = (fn, ms, ...args) => {
          const id = set(() => { timers.delete(id); fn(...args); }, ms);
          timers.add(id); return id;
        };
        globalThis.clearTimeout = id => { timers.delete(id); clear(id); };
        globalThis.resourceCounts = () => ({ workers: workers.size, timers: timers.size });
      });
      let signCalls = 0;
      await page.exposeFunction('fixturePubkey', async () => signer.pubkey);
      await page.exposeFunction('fixtureSign', async event => { signCalls++; return signer.sign(event); });
      await page.goto(base);
      await page.waitForFunction(() => typeof window.createClient === 'function');
      const urls = [first.url, second.url];
      const result = await page.evaluate(async ({ urls, a, b }) => {
        const signer = { getPublicKey: window.fixturePubkey, signEvent: window.fixtureSign };
        window.left = window.createClient({ relays: [urls[0]], storage: { namespace: 'a' }, signer });
        window.right = window.createClient({ relays: [urls[1]], storage: { namespace: 'b' } });
        await Promise.all([left.ready, right.ready]);
        const duplicate = window.createClient({ relays: [], storage: { namespace: 'a' } });
        const duplicateRejected = await duplicate.ready.then(() => false, () => true);
        await duplicate.close();
        const filters = [{ kinds:[1], '#t':['lib'] }, { kinds:[30023] }];
        const [l, r] = await Promise.all([left.query(filters), right.query(filters)]);
        await right.setRelays([]);
        const isolated = await right.query({ ids:[a] });
        window.arrivals = [];
        window.eose = 0;
        window.sub = left.subscribe({ kinds:[1], limit:0 }, { onEvent:e=>arrivals.push(e.id), onEose:()=>eose++ });
        await sub.ready;
        return { l:l.map(e=>e.id), r:r.map(e=>e.id), isolated, duplicateRejected };
      }, { urls, a:a.id, b:b.id });
      assert.deepEqual(result, { l:[a.id], r:[b.id], isolated:[], duplicateRejected:true });
      await until(() => page.evaluate(() => eose === 1), name + ' EOSE');
      first.add(live);
      await until(() => page.evaluate(id => arrivals.includes(id), live.id), name + ' live delivery');
      first.disconnect();
      await until(() => first.connections() === 0, name + ' disconnected');
      await until(() => first.activeReads() > 0, name + ' subscription replayed');
      first.add(recovered);
      await until(() => page.evaluate(id => arrivals.includes(id), recovered.id), name + ' live after reconnect');
      assert.deepEqual(await page.evaluate(() => ({ arrivals, eose })), { arrivals:[live.id, recovered.id], eose:1 });
      const posted = await page.evaluate(async ({ urls, template }) => {
        await left.setRelays(urls);
        return left.publish(template);
      }, { urls, template:template('signed via fixture') });
      assert.equal(signCalls, 1);
      assert.deepEqual(posted.relays, [
        {url:first.url,ok:true,message:'stored'},
        {url:second.url,ok:false,message:'blocked: fixture'},
      ].sort((a,b)=>a.url.localeCompare(b.url)));
      assert.equal(first.published[0].id, posted.id);
      assert.equal(second.published[0].id, posted.id);
      assert.equal(first.published[0].pubkey, signer.pubkey);
      // A signed event publishes without a signer; invalid signatures reject.
      const signed = author.sign(template('already signed'));
      const signedResult = await page.evaluate(async ({ url, signed }) => {
        await right.setRelays([url]);
        const invalid = await right.publish({...signed,content:'tampered'}).then(()=>false,()=>true);
        const result = await right.publish(signed);
        return { invalid, result };
      }, { url:first.url, signed });
      assert.equal(signedResult.invalid, true);
      assert.deepEqual(signedResult.result.relays,[{url:first.url,ok:true,message:'stored'}]);
      assert.equal(signCalls, 1);
      const stopped = await page.evaluate(async () => {
        sub.close();
        const start = performance.now();
        const timed = await left.query({search:'silent'}, {timeout:180});
        const elapsed = performance.now()-start;
        const waiting = left.query({search:'silent'}, {timeout:20000}).then(()=>false,()=>true);
        await Promise.all([left.close(),right.close()]);
        return { timed, elapsed, rejected:await waiting, resources:resourceCounts() };
      });
      assert.deepEqual(stopped.timed, []);
      assert(stopped.elapsed >= 150 && stopped.elapsed < 3000);
      assert(stopped.rejected);
      assert.deepEqual(stopped.resources,{workers:0,timers:0});
      await until(() => first.connections()===0 && second.connections()===0, name + ' sockets');
      await until(() => page.workers().length===0, name + ' browser workers');
      const restored = await page.evaluate(async id => {
        const reader = window.createClient({relays:[],storage:{namespace:'a'}});
        const rows = await reader.query({ids:[id]});
        await reader.close();
        return { ids:rows.map(e=>e.id), resources:resourceCounts() };
      }, a.id);
      assert.deepEqual(restored,{ids:[a.id],resources:{workers:0,timers:0}});
      // Main-page compilation can be forbidden by CSP or missing; Worker fallback stays usable.
      const fallback = await page.evaluate(async ({ url, id }) => {
        const compile = WebAssembly.compileStreaming;
        try {
          WebAssembly.compileStreaming = () => Promise.reject(new Error('fixture CSP'));
          const c = window.createClient({ relays: [url] });
          const rows = await c.query({ ids: [id] });
          await c.close();
          WebAssembly.compileStreaming = undefined;
          const d = window.createClient({ relays: [url] });
          const more = await d.query({ ids: [id] });
          await d.close();
          return { ids: rows.map(e => e.id), more: more.map(e => e.id), resources: resourceCounts() };
        } finally { WebAssembly.compileStreaming = compile; }
      }, { url:first.url, id:a.id });
      assert.deepEqual(fallback,{ids:[a.id],more:[a.id],resources:{workers:0,timers:0}});
      const earlyClose = await page.evaluate(async url => {
        const c = window.createClient({ relays: [url] });
        const rejected = c.ready.then(() => false, () => true);
        await c.close();
        return { rejected: await rejected, resources: resourceCounts() };
      }, first.url);
      assert.deepEqual(earlyClose,{rejected:true,resources:{workers:0,timers:0}});
      await checkBudgets(page, first.url, a.id);
      await checkDetails(page, a, signer);
      await checkConsent(page, signer, until);
      await checkFirstUse(browser, base, name);
      console.log("ok lava89lib " + name + " AUTH decline, retry, cancellation, stale replies, close and fatal abort");
      console.log("ok lava89lib " + name + " per-relay outcomes, caps, demand-bound AUTH and reconnect");
      assert.deepEqual(errors, []);
      console.log('ok lava89lib ' + name + ' read/live/EOSE/reconnect/sign/OK/reject/isolate/reload/timeout/close');
    } finally {
      await browser.close();
      await first.close();
      await second.close();
    }
  }
} finally {
  await served.httpServer.close();
}
