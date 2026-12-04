import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { transformSync } from 'esbuild';
import { chromium } from 'playwright-core';

const source = transformSync(
  readFileSync(new URL('../src/shared/renamed-key.ts', import.meta.url), 'utf8'),
  {
    loader: 'ts',
    format: 'esm',
  },
).code;
const server = createServer((req, res) => {
  if (req.url === '/migration.js') {
    res.setHeader('Content-Type', 'text/javascript');
    res.end(source);
  } else {
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><title>Storage migration fixture</title>');
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const a = await context.newPage();
  const b = await context.newPage();
  const origin = `http://127.0.0.1:${server.address().port}`;
  await Promise.all([a.goto(origin), b.goto(origin)]);
  await a.evaluate(() => localStorage.setItem('lkjstr:fixture', 'old'));
  const migrate = (page) =>
    page.evaluate(async () => {
      const { renamedKey } = await import('/migration.js');
      return renamedKey(localStorage, 'lkjstr:fixture', 'lava89:fixture');
    });
  assert.deepEqual(await Promise.all([migrate(a), migrate(b)]), [
    'lava89:fixture',
    'lava89:fixture',
  ]);
  assert.deepEqual(
    await b.evaluate(() => [
      localStorage.getItem('lkjstr:fixture'),
      localStorage.getItem('lava89:fixture'),
    ]),
    ['old', 'old'],
  );
  await a.evaluate(() => localStorage.setItem('lava89:fixture', 'new'));
  assert.equal(await migrate(b), 'lava89:fixture');
  assert.equal(await b.evaluate(() => localStorage.getItem('lava89:fixture')), 'new');
  await context.close();
} finally {
  await browser?.close();
  server.close();
}
console.log('ok two fresh browser tabs copied optional record');
