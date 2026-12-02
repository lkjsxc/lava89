import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright-core';
import { privateScene } from './shots-dm-fixture.ts';

const server = spawn(process.execPath, [
  fileURLToPath(new URL('./serve.ts', import.meta.url)),
  '--port=0',
  '--test-relay=ws://127.0.0.1:1',
  ...(process.env.LAVA89_DM_RECIPIENT_DIST
    ? [`--dist=${process.env.LAVA89_DM_RECIPIENT_DIST}`]
    : []),
]);
const failures: string[] = [];
try {
  const [address] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(([code]) => {
      throw new Error(`Server exited ${code}`);
    }),
  ]);
  const origin = String(address).trim();
  for (const phone of [false, true]) {
    const browser = await (phone ? webkit : chromium).launch();
    try {
      for (const existing of [false, true]) {
        for (const use of phone ? ['tap'] : ['click', 'Enter', 'Space']) {
          const context = await browser.newContext({
            viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
            hasTouch: phone,
            isMobile: phone,
          });
          try {
            await context.route('**/*', (route) =>
              route.request().url().startsWith(origin) ? route.continue() : route.abort(),
            );
            await context.addInitScript(() =>
              localStorage.setItem('lkjstr:mock', '{"live":false}'),
            );
            const page = await context.newPage();
            page.setDefaultTimeout(4000);
            await page.goto(origin);
            await page.locator('.acct:not(.out)').waitFor();
            if (existing) await privateScene(page, 'list', 'en');
            await page.keyboard.press('Alt+Shift+M');
            const inbox = page.locator('.view[data-kind="messages"]:visible');
            const peer = existing
              ? (await inbox.locator('.list .chan .name').first().innerText()).trim()
              : 'Lena Fischer';
            await inbox.locator('input[type="search"]').fill(peer);
            const row = inbox.locator(existing ? '.list .chan' : '.dm-directory .chan').filter({
              has: page.getByText(peer, { exact: true }),
            });
            await row.waitFor();
            if (use === 'click' || use === 'tap') await row.locator('[data-face]')[use]();
            else {
              await row.focus();
              await page.keyboard.press(use);
            }
            await page.locator('.view[data-kind="message"]:visible .dm-head').waitFor();
            assert.equal(
              (
                await page.locator('.view[data-kind="message"]:visible .dm-head .pname').innerText()
              ).trim(),
              peer,
            );
            console.log(
              `ok ${existing ? 'existing' : 'new'} recipient ${use} at ${phone ? '390x844' : '1440x900'}`,
            );
          } catch (error) {
            failures.push(`${existing ? 'existing' : 'new'} ${use}: ${String(error)}`);
          } finally {
            await context.close();
          }
        }
      }
    } finally {
      await browser.close();
    }
  }
  assert.deepEqual(failures, []);
} finally {
  const exited = once(server, 'exit');
  if (server.kill()) await exited;
}
