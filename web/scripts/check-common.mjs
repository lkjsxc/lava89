// Exercise the packaged UI on a fresh local origin with controlled room, note and signer answers.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium, webkit } from 'playwright-core';
import { commonFixture } from './check-common-fixture.mjs';

const server = spawn(
  process.execPath,
  ['scripts/serve.ts', '--port=0', '--test-relay=ws://127.0.0.1:1', ...process.argv.slice(2)],
  { stdio: ['ignore', 'pipe', 'inherit'] },
);
try {
  const [address] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('server exited');
    }),
  ]);
  const base = String(address).trim();
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch();
    try {
      for (const width of [390, 1440]) {
        for (const kind of ['messages', 'old-messages', 'home']) {
          const context = await browser.newContext({
            viewport: { width, height: 844 },
            locale: 'en-US',
            serviceWorkers: 'block',
          });
          try {
            await context.addInitScript((kind) => {
              localStorage.setItem(
                'lkjstr:layout:main',
                JSON.stringify({
                  type: 'pane',
                  id: 'common',
                  tabs: [kind, 'settings'],
                  active: kind,
                }),
              );
            }, kind);
            await context.route('**/*', (route) =>
              route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
            );
            await context.route(/\/engine-[0-9a-f]{16}\.js$/, (route) =>
              route.fulfill({
                contentType: 'text/javascript',
                body: `import {workerTransport as real} from '${new URL(route.request().url()).pathname}?native'; export const workerTransport = (${commonFixture})(real);`,
              }),
            );
            const page = await context.newPage();
            page.setDefaultTimeout(12000);
            await page.goto(base);
            const view = page.locator(`.view[data-kind="${kind}"]:visible`);
            if (kind === 'home') {
              const note = view.locator('.note').filter({ hasText: 'Meeting at ten.' }).first();
              for (const selector of ['.a-heart', '.actx-react']) {
                await note.locator(selector).click();
                const toast = page.locator('.toast').last();
                await toast.waitFor();
                assert.equal(await toast.innerText(), 'The signer did not answer.');
              }
              assert.deepEqual(await page.evaluate(() => window.commonFixture.targets), [
                '1'.repeat(64),
                '2'.repeat(64),
              ]);
            } else {
              const row = view.locator('.list .chan').first();
              await row.waitFor();
              assert.match(await row.innerText(), /Mika/);
              const time = row.locator('time');
              const before = await time.innerText();
              assert.match(before, /[0-9]{2}:[0-9]{2}$/);
              const title = await time.getAttribute('title');
              assert.match(await row.innerText(), /You: See you tomorrow\./);
              assert.equal(await row.locator('.cnew').count(), kind === 'messages' ? 1 : 0);
              await page.locator('.tab[data-view="settings"]').click();
              await page.locator('[data-entry="relativeTime"] input').check();
              await page.locator(`.tab[data-view="${kind}"]`).click();
              assert.equal(await time.innerText(), '1h');
              assert.equal(await time.getAttribute('title'), title);
              if (kind === 'messages') {
                await view.locator('input[type="search"]').fill('Mika');
                assert.equal(await row.getAttribute('role'), 'button');
                await row.press('Space');
              } else {
                assert.equal(await row.getAttribute('role'), 'link');
                await row.press('Enter');
              }
              await page
                .locator(
                  `.view[data-kind="${kind === 'messages' ? 'message' : 'old-message'}"]:visible`,
                )
                .waitFor();
            }
            assert.match(
              await page.evaluate(() => window.commonFixture.engine),
              /^rust-wasm-(worker|shared)$/,
            );
            console.log(`ok common ${kind} ${engine.name()} ${width}`);
          } finally {
            await context.close();
          }
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  const exited = once(server, 'exit');
  if (server.kill()) await exited;
}
