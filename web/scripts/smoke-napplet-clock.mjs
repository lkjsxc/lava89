// Exercise the exact checked-web installer input, without rebuilding or rewriting it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { seedLayouts } from './smoke-seed.mjs';

const root = resolve(import.meta.dirname, '../..');
const dist = resolve(process.env.LKJSTR_SMOKE_DIST ?? `${root}/dist`);
assert.ok(
  readdirSync(dist).some((name) => /^engine-[a-f0-9]{16}\.wasm$/.test(name)),
  'Clock smoke requires the real packaged Worker',
);
const workspaceCsp = readFileSync(new URL('./workspace.csp', import.meta.url), 'utf8').trim();
const samples = JSON.parse(readFileSync(`${root}/napplets/manifests.json`, 'utf8'));
const server = spawn(process.execPath, ['scripts/serve.ts', `--dist=${dist}`, '--port=0'], {
  cwd: resolve(root, 'web'),
});
let browser;
try {
  const base = await Promise.race([
    once(server.stdout, 'data').then(([data]) => String(data).trim()),
    once(server, 'exit').then(([code]) => Promise.reject(Error(`server exited: ${code}`))),
  ]);
  browser = await chromium.launch({
    executablePath: process.env.LKJSTR_CHROME,
    args: [
      '--no-sandbox',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  const ctx = await browser.newContext({ serviceWorkers: 'block', locale: 'en-US' });
  await seedLayouts(ctx);
  await ctx.route('**/*', (route) =>
    route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
  );
  await ctx.routeWebSocket('**/*', (socket) => socket.close());
  const page = await ctx.newPage();
  const response = await page.goto(`${base}/open/${samples.clock.reference}`);
  assert.equal(response.status(), 200);
  assert.equal(response.headers()['content-security-policy'], workspaceCsp);
  const clock = page
    .frameLocator('iframe.napplet-frame:visible')
    .frameLocator('iframe[sandbox="allow-scripts"]')
    .locator('#time')
    .filter({ hasText: /^\d\d:\d\d$/ });
  await clock.waitFor({ timeout: 30000 });
  assert.ok(
    await clock.evaluate((node) => {
      const { left, right, top, bottom } = node.getBoundingClientRect();
      return left > 8 && right < innerWidth - 8 && top > 8 && bottom < innerHeight - 8;
    }),
  );
  console.log('ok packaged Clock napplet');
} finally {
  await browser?.close();
  server.kill();
}
