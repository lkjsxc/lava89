import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { chromium } from 'playwright-core';

const transport = readFileSync(new URL('../engine/transport.js', import.meta.url), 'utf8');
const helper = (name) => readFileSync(new URL('../engine/' + name, import.meta.url), 'utf8');
const probe = `const id = crypto.randomUUID();
const attach = port => {
  port.start();
  port.onmessage = ({data}) => {
    if (data.t === 'heartbeat') port.postMessage({t:'heartbeat'});
    if (data.t === 'configure') port.postMessage({t:'probe', id});
  };
  port.postMessage({t:'ready'});
};`;
const server = createServer((req, res) => {
  const [, graph, file] = req.url.split('/');
  if (!['old', 'new', 'fallback'].includes(graph)) { res.writeHead(404).end(); return; }
  if (file === 'transport.js') {
    res.setHeader('Content-Type', 'text/javascript');
    return res.end(graph === 'old' ? transport.replace('lava89-engine-v1:', 'lkjstr-engine-v1:') : transport);
  }
  if (file === 'shared.js' || file === 'worker.js') {
    res.setHeader('Content-Type', 'text/javascript');
    return res.end(probe + (file === 'shared.js' ? 'self.onconnect = e => attach(e.ports[0]);' : "self.onmessage = e => { if (e.data.t === 'connect') attach(e.ports[0]); };"));
  }
  if (['transport-lifecycle.js','transport-admission.js','transport-host.js','transport-avatars.js'].includes(file)) {
    res.setHeader('Content-Type', 'text/javascript');
    return res.end(helper(file));
  }
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><script type="module">
    ${graph === 'fallback' ? 'window.SharedWorker = undefined;' : ''}
    import {workerTransport} from './transport.js';
    window.transport = workerTransport();
    transport.listen(msg => {
      if (msg.t === 'ready' || msg.t === 'reconnect') transport.post({t:'configure'});
      if (msg.t === 'probe') document.body.textContent = msg.id;
    });
  </script><body></body>`);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  browser = await chromium.launch();
  const context = await browser.newContext();
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function open(graph) {
    const page = await context.newPage();
    await page.goto(origin + '/' + graph + '/');
    await page.waitForFunction(() => document.body.textContent.length === 36);
    return {page, id: await page.locator('body').textContent()};
  }
  const old = await open('old');
  const one = await open('new');
  const two = await open('new');
  assert.equal(one.id, two.id);
  assert.notEqual(one.id, old.id);
  const fallbackOne = await open('fallback');
  const fallbackTwo = await open('fallback');
  assert.equal(fallbackOne.id, fallbackTwo.id);
  assert.notEqual(fallbackOne.id, one.id);
  const locks = await fallbackTwo.page.evaluate(() => navigator.locks.query());
  assert(locks.held.some(x => x.name.startsWith('lava89-engine-v1:') && x.name.includes('/fallback/')));
  await context.close();
  console.log('ok new tabs share, old graph isolated, fallback shares lock owner');
} finally {
  await browser?.close();
  server.close();
}
