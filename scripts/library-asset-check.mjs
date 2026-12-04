// Exercise the documented non-Vite asset layouts from a separately installed package.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, cp } from 'node:fs/promises';
import { resolve, join, extname } from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { actor, relay } from './library-browser-relay.mjs';
const app = resolve(process.argv[2]);
const require = createRequire(join(app, 'package.json'));
const webpack = require('webpack');
const esbuild = require('esbuild');
const entry = join(app, 'main.js');
const pkg = join(app, 'node_modules/lava89lib');
await new Promise((yes, no) => webpack({ context: app, mode: 'production', entry, output: { path: join(app, 'webpack'), filename: 'main.js' }, experiments: { outputModule: true } }, (err, stats) => err || stats.hasErrors() ? no(err ?? new Error(stats.toString())) : yes()));
await mkdir(join(app, 'esbuild/assets'), { recursive: true });
for (const asset of ['index.js', 'worker.js', 'lava89_engine.js', 'lava89_engine_bg.wasm']) await cp(join(pkg, asset), join(app, 'esbuild/assets', asset));
await esbuild.build({ entryPoints: [entry], outfile: join(app, 'esbuild/main.js'), bundle: true, format: 'esm', external: ['lava89lib'] });
await writeFile(join(app, 'webpack/index.html'), '<script type="module" src="./main.js"></script>');
await writeFile(join(app, 'esbuild/index.html'), '<script type="importmap">{"imports":{"lava89lib":"./assets/index.js"}}</script><script type="module" src="./main.js"></script>');
await writeFile(join(app, 'plain.html'), '<script type="module">import {createClient} from "./node_modules/lava89lib/index.js"; window.createClient=createClient;</script>');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' };
const server = createServer(async (req, res) => {
  try {
    const file = resolve(app, '.' + new URL(req.url, 'http://127.0.0.1').pathname);
    if (!file.startsWith(app + '/')) throw new Error('invalid path');
    res.setHeader('Content-Type', mime[extname(file)] ?? 'application/octet-stream');
    res.end(await readFile(file));
  } catch { res.statusCode = 404; res.end(); }
});
await new Promise(yes => server.listen(0, '127.0.0.1', yes));
const signed = actor().sign({ created_at: Math.floor(Date.now()/1000), kind: 1, tags: [], content: 'asset smoke' });
const r = await relay([signed]);
const browser = await chromium.launch({ headless: true });
try {
  for (const path of ['webpack/index.html', 'esbuild/index.html', 'plain.html']) {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/${path}`);
    await page.waitForFunction(() => !!window.createClient);
    const result = await page.evaluate(async url => {
      const c = window.createClient({ relays: [url] });
      try { return await c.query({ kinds: [1] }, { timeout: 6000 }); }
      finally { await c.close(); }
    }, r.url);
    assert.deepEqual(result, [signed], path);
    await page.close();
    console.log('ok lava89lib installed assets', path);
  }
} finally {
  await browser.close();
  await r.close();
  await new Promise(yes => server.close(yes));
}
