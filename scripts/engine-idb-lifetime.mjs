// Production-Worker regression: repeated reads and failed/deadline requests release both handlers.
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { browserTmp } from '../web/scripts/browser-tmp.ts';
import { lifetimeBoot } from './engine-idb-lifetime-worker.mjs';

const pkg = resolve(process.env.LKJSTR_ENGINE_PKG ?? 'tmp/engine-dist');
const output = resolve(process.env.LKJSTR_ENGINE_REPORT ?? 'tmp/engine-idb-lifetime');
await mkdir(output, { recursive: true });
process.env.TMPDIR = browserTmp(resolve(process.env.LKJSTR_TEST_TMPDIR ?? 'tmp/t'));
const delay = ms => new Promise(done => setTimeout(done, ms));
const report = { package: pkg, started: new Date().toISOString(), checks: [], batches: [] };
const check = (name, ok) => {
  report.checks.push({ name, ok: !!ok });
  console.log((ok ? 'ok ' : 'FAIL ') + name);
};
let server, browser, context;
try {
  server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://fixture').pathname;
    if (path === '/') return void response.end('<!doctype html><title>IDB lifetime</title>');
    if (path === '/probe.js')
      return void response.writeHead(200, { 'content-type': 'text/javascript' }).end(lifetimeBoot());
    if (!['/lkjstr_engine.js', '/lkjstr_engine_bg.wasm'].includes(path))
      return void response.writeHead(404).end();
    try {
      response.writeHead(200, {
        'content-type': path.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
      }).end(await readFile(join(pkg, path)));
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({
    executablePath: process.env.LKJSTR_CHROME ??
      process.env.HOME + '/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome',
    args: ['--no-sandbox'],
  });
  context = await browser.newContext();
  await context.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto(origin);
  await page.evaluate(() => {
    const worker = new Worker('/probe.js', { type: 'module' });
    const pending = new Map();
    let serial = 0;
    globalThis.probeReady = false;
    globalThis.engineReady = false;
    worker.onmessage = ({ data }) => {
      if (data.t === 'ready') globalThis.engineReady = true;
      if (data.probe === 'ready') globalThis.probeReady = true;
      else if (data.probe && pending.has(data.probe)) {
        pending.get(data.probe)(data);
        pending.delete(data.probe);
      }
    };
    globalThis.probeSend = msg => worker.postMessage(msg);
    globalThis.probeControl = (t, fields = {}) => new Promise((resolve, reject) => {
      const req = 'probe-' + ++serial;
      const timeout = setTimeout(() => { pending.delete(req); reject(Error('probe timeout')); }, 5000);
      pending.set(req, value => { clearTimeout(timeout); resolve(value); });
      worker.postMessage({ t, req, ...fields });
    });
  });
  await page.waitForFunction(() => globalThis.probeReady && globalThis.engineReady, undefined, { timeout: 30000 });
  const control = (t, fields = {}) => page.evaluate(([t, fields]) => probeControl(t, fields), [t, fields]);
  const send = message => page.evaluate(message => probeSend(message), message);
  const ids = Array.from({ length: 32 }, (_, index) => 'ab' + index.toString(16).padStart(62, '0'));
  for (const mode of [...Array(12).fill('ready'), 'failed', 'hold', 'ready']) {
    const before = await control('probe.mode', { mode });
    const sub = 'lifetime-' + report.batches.length;
    await send({ t: 'open', sub, query: { source: 'global' } });
    await send({ t: 'hint', hint: { visibleSubs: [sub], pageHidden: false, idle: false, saveData: false } });
    await send({ t: 'cache.hold', sub, rows: ids.map(id => ({ id, key: id })) });
    let after;
    for (let attempt = 0; attempt < 80; attempt++) {
      await delay(50);
      after = await control('probe.sample');
      if (after.completed >= (mode === 'ready' ? 32 : 1)) break;
    }
    // Includes the shortened 100 ms request deadline in the withheld-callback case.
    await delay(200);
    after = await control('probe.sample');
    await send({ t: 'close', sub });
    await delay(50);
    const closed = await control('probe.sample');
    report.batches.push({ mode, before, after, closed });
    check(mode + ' batch ' + report.batches.length + ' completed the controlled read',
      after.completed >= (mode === 'ready' ? 32 : 1));
    check(mode + ' batch ' + report.batches.length + ' detached both request handlers', after.handlers === 0);
  }
  const ready = report.batches.filter(batch => batch.mode === 'ready');
  const growth = ready.at(-1).closed.refs - ready[1].closed.refs;
  report.externalReferenceGrowth = growth;
  check('repeated success, error and timeout reads do not retain WASM references', growth <= 8);
  await control('probe.stop');
} catch (error) {
  report.failure = String(error.stack ?? error);
  console.error(report.failure);
} finally {
  await context?.close();
  await browser?.close();
  server?.closeAllConnections();
  if (server?.listening) await new Promise(done => server.close(done));
  report.finished = new Date().toISOString();
  report.ok = !report.failure && report.checks.every(check => check.ok);
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}
