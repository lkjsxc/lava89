import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { fakeRelay } from './browser-relay.mjs';
import { signed } from './nostr/test-fixture.mjs';

const packageDir = resolve(process.env.LAVA89_ENGINE_PKG ?? 'tmp/engine-dist');
const html = '<!doctype html><p>Signed fixture</p>';
const digest = (text) => createHash('sha256').update(text).digest('hex');
const hash = digest(html);
const tags = [['d', 'fixture'], ['x', hash], ['server', 'https://blossom.fixture.example']];
const manifest = signed('Fixture napplet', '', Math.floor(Date.now() / 1000), { kind: 35129, tags });

const boot = `
  const NativeSocket = self.WebSocket;
  self.WebSocket = class extends NativeSocket {
    constructor(url, protocols) {
      if (new URL(url).origin !== location.origin.replace('http:', 'ws:')) throw Error('public socket blocked');
      super(url, protocols);
    }
  };
  const nativeFetch = self.fetch.bind(self);
  self.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input, location);
    if (url.origin === 'https://blossom.primal.net') {
      if (input.credentials !== 'omit' || input.redirect !== 'follow' || input.referrerPolicy !== 'no-referrer')
        throw Error('wrong configured Blossom request policy');
      return nativeFetch(new Request(location.origin + '/redirect' + url.pathname, input)).then((response) => {
        // The local socket stands in for the HTTPS CDN; keep its real redirect and body.
        Object.defineProperty(response, 'url', { value: 'https://media.primal.net' + new URL(response.url).pathname });
        return response;
      });
    }
    if (url.origin === 'https://blossom.fixture.example') {
      if (input.credentials !== 'omit' || input.redirect !== 'error' || input.referrerPolicy !== 'no-referrer')
        throw Error('wrong Blossom request policy');
      return nativeFetch(new Request(location.origin + '/blob' + url.pathname, input));
    }
    if (url.origin !== location.origin) return Promise.reject(Error('public fetch blocked'));
    return nativeFetch(input, init);
  };
  import init, { start } from './lava89_engine.js';
  const queued = [];
  self.onmessage = (event) => queued.push(event);
  await init();
  self.host = start();
  for (const event of queued) self.onmessage(event);
`;

test('real Worker resolves and checks a signed manifest and its Blossom artifact', async (t) => {
  const relay = fakeRelay();
  relay.add(manifest);
  let blob = html;
  let fetches = 0;
  let cdnFile;
  const server = createServer(async (req, res) => {
    switch (req.url) {
      case '/': return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Napplet fixture</title>');
      case '/worker.js': return res.writeHead(200, { 'content-type': 'text/javascript' }).end(boot);
      case '/lava89_engine.js':
      case '/lava89_engine_bg.wasm': {
        const type = req.url.endsWith('.wasm') ? 'application/wasm' : 'text/javascript';
        try { return res.writeHead(200, { 'content-type': type }).end(await readFile(join(packageDir, req.url))); }
        catch { return res.writeHead(404).end(); }
      }
      case `/blob/${hash}`:
        fetches++;
        return res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }).end(blob);
      case `/redirect/${hash}`:
        return cdnFile
          ? res.writeHead(302, { location: `/cdn/${cdnFile}` }).end()
          : res.writeHead(404).end();
      case `/cdn/${cdnFile}`:
        return res.writeHead(200, { 'content-type': 'text/html' }).end(html);
      default: return res.writeHead(404).end();
    }
  });
  const sockets = new WebSocketServer({ server });
  sockets.on('connection', (socket) => relay.route({
    send: (message) => socket.send(message),
    onClose: (fn) => socket.on('close', fn),
    onMessage: (fn) => socket.on('message', fn),
  }));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
    return new Promise((done) => {
      server.close(done);
      server.closeAllConnections(); // Chrome closes in a later hook; its open requests must not hold close
    });
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const page = await browser.newPage();
  await page.goto(origin);
  await page.evaluate(() => {
    const worker = new Worker('/worker.js', { type: 'module' });
    const messages = [];
    worker.onmessage = ({ data }) => messages.push(data);
    Object.assign(window, { worker, messages });
  });
  await page.waitForFunction(() => window.messages.some((m) => m.t === 'ready' && m.version >= 24));
  await page.evaluate(({ id, origin }) => {
    const relays = [{ url: origin.replace('http:', 'ws:'), read: true, write: false, search: false }];
    window.worker.postMessage({ t: 'relays', relays });
    window.worker.postMessage({ t: 'open', sub: 'manifest', query: {
      source: 'custom', applet: { events: true, filter: { kinds: [35129], ids: [id], limit: 1 } },
    } });
    window.worker.postMessage({ t: 'window', sub: 'manifest', anchor: 'top', before: 0, after: 1 });
    window.worker.postMessage({ t: 'hint', hint: { visibleSubs: ['manifest'], pageHidden: false, idle: false, saveData: false } });
  }, { id: manifest.id, origin });
  const delivered = await page.waitForFunction(() => window.messages
    .flatMap((message) => message.t === 'rows' ? message.rows : [])
    .find((row) => row.kind === 'applet-event' && row.event)?.event);
  assert.deepEqual(await delivered.jsonValue(), manifest);

  const load = async (req, event, bundled) => {
    await page.evaluate((msg) => window.worker.postMessage(msg), { t: 'napplet.artifact', req, event, bundled });
    const answer = await page.waitForFunction((id) => window.messages
      .find((m) => m.t === 'napplet.artifact' && m.req === id), req);
    return answer.jsonValue();
  };
  const result = await load('relay', await delivered.jsonValue());
  assert.equal(result.manifest.hash, hash);
  assert.equal(result.html, html);
  assert.equal(fetches, 1);
  assert.equal((await load('bundled', manifest, html)).html, html);
  const wrongSignature = { ...manifest, sig: '0'.repeat(128) };
  assert.equal((await load('signature', wrongSignature)).fault, 'signature');
  const twoHashes = signed(manifest.content, '', manifest.created_at, { kind: manifest.kind, tags: [...tags, ['x', hash]] });
  assert.equal((await load('duplicates', twoHashes)).fault, 'manifest');
  assert.equal(fetches, 1);
  blob = '<p>Unverified fixture</p>';
  assert.equal((await load('hash', manifest)).fault, 'artifact-hash');
  assert.equal(fetches, 2);
  const redirected = signed(manifest.content, '', manifest.created_at, {
    kind: manifest.kind, tags: [...tags.slice(0, 2), ['server', 'https://blossom.primal.net']],
  });
  cdnFile = `${hash}.html`;
  assert.equal((await load('redirect', redirected)).html, html);
  cdnFile = 'wrong.html';
  assert.equal((await load('wrong-redirect', redirected)).fault, 'artifact-unavailable');
});
