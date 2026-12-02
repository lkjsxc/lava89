// Real app smoke: quote in ordinary Global, then genuine composer publication during read cooldown.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { referenceFixture, clock } from './perf-reference-fixture.mjs';
import { account, setup } from './signing-latency-page.mjs';

const relay = await referenceFixture(resolve(process.argv[2] ?? 'dist'), true);
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME ?? chromium.executablePath(),
    args: ['--no-sandbox', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  const context = await setup(browser, relay, 80);
  await context.routeWebSocket('**/*', socket => {
    if (socket.url() === relay.relay) socket.connectToServer();
    else socket.close();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(relay.origin);
  await page.waitForFunction(() => window.signProbe?.ready());
  await account(page, 'local');
  const wrapper = page.locator('.view[data-kind="global"] .note', { hasText: 'Perf quote wrapper' }).first();
  await wrapper.locator('.quote').filter({ hasText: 'Perf quoted target' }).waitFor();
  const request = relay.requests.findIndex(r => r.filters.some(f => f.ids?.includes(relay.quote.id)));
  assert.ok(request >= 0, 'quote fetched by immutable ID');
  // Routine bootstrap must not all drain before the visible reference is served.
  const lateBootstrap = relay.requests.slice(request + 1).some(r => r.filters.some(f => f.kinds?.includes(10063) || f.kinds?.includes(10050)));
  if (!lateBootstrap) {
    await delay(800);
    assert.ok(relay.requests.slice(request + 1).some(r => r.filters.some(f => f.kinds?.includes(10063) || f.kinds?.includes(10050))), 'visible reference waited behind account bootstrap');
  }
  // The read-side cooldown must not hold a signed post.
  assert.ok(relay.cooldown() > 0);
  await delay(50);
  const compose = page.locator('.view[data-kind="compose"]:visible');
  const body = 'Disposable loopback performance post';
  await compose.locator('textarea').fill(body);
  const press = clock();
  await compose.getByRole('button', { name: 'Post', exact: true }).click();
  await page.waitForFunction(() => window.signProbe.rows.some(r => r.kind === 'note' && r.ok), null, { timeout: 5000 });
  const post = await page.evaluate(() => {
    const { id, signed, finish } = window.signProbe.rows.find(r => r.kind === 'note' && r.ok);
    return { id, signed, finish };
  });
  const receipt = relay.deliveries.get(post.id);
  assert.equal(receipt?.content, body);
  assert.ok(receipt.ack >= receipt.frame && post.finish >= receipt.ack, 'positive OK is necessary');
  assert.ok(receipt.ack - press < 5000, 'read cooldown must not hold the write');
  assert.equal(await compose.locator('textarea').inputValue(), '');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ quoteRequestIndex: request, pressToSignedMs: post.signed - press, pressToOkMs: receipt.ack - press }));
  await context.close();
} finally {
  await browser?.close();
  await relay.close();
}
