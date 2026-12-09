// Owner Post 196288 (2026-12-10): posts carried buttons nobody needs, such as the copy of the send log. This check
// looks at each control that was removed or moved, at 390 and 1440 px on the mock engine, and fails if it is back:
// the send log on a waiting post, Copy event ID in a note's and a reaction's …, Open as JSON on a reaction, the relay
// tab's second Copy the relay address, the Accounts row's Profile button and the Wallet welcome's dead buttons. It also
// checks that Settings › About › Copy for a report carries the send log. LAVA89_BUTTON_SHOTS=dir keeps a picture of
// each scene. Failures are collected, so a run on an older build lists every control it still has.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';

const shots = process.env.LAVA89_BUTTON_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const signedIn = '{"live":false}';
const slowSend = '{"live":false,"slow":{"when":"Fixture","sign":13500,"relays":1800}}';
const signedOut = '{"live":false,"accounts":"none"}';
const visible = (page: Page, kind: string) => page.locator(`.view[data-kind="${kind}"]:visible`);
const items = (page: Page, name: string) =>
  page.getByRole('menu').getByRole('menuitem', { name, exact: true });

/** A view from the New tab page, as a reader would open it. */
async function launch(page: Page, word: string, kind: string): Promise<void> {
  await page.keyboard.press('Alt+Shift+N');
  await page.keyboard.type(word);
  await page.locator('.ncard > b').getByText(word, { exact: true }).first().click();
  await visible(page, kind).locator(':scope > *:visible').first().waitFor();
}

async function post(page: Page, text: string): Promise<void> {
  await page.keyboard.press('n');
  const composer = visible(page, 'compose');
  await composer.locator('textarea').fill(text);
  await composer.locator('.btn.primary:visible').click();
  await page.locator('.cdraft, .home-draft').first().waitFor();
}

const only = process.env.ONLY;
const scenes: [string, string, (page: Page) => Promise<void>][] = [
  [
    'note-menu',
    signedIn,
    async (page) => {
      const row = visible(page, 'home').locator('.list .note:has(.a-more)').first();
      await row.locator('.a-more').first().click();
      await items(page, 'Open as JSON').waitFor();
      assert.equal(await items(page, 'Copy event ID').count(), 0, 'note … has Copy event ID');
    },
  ],
  [
    'reaction-menu',
    signedIn,
    async (page) => {
      await page.keyboard.press('g');
      await page.keyboard.press('n');
      const row = visible(page, 'notifications').locator('.notif[data-type="reaction"]').first();
      await row.locator('.actx-more').first().click();
      await items(page, 'Copy link').waitFor();
      assert.equal(await items(page, 'Copy event ID').count(), 0, 'reaction … has Copy event ID');
      assert.equal(await items(page, 'Open as JSON').count(), 0, 'reaction … has Open as JSON');
    },
  ],
  [
    'relay-menu',
    signedIn,
    async (page) => {
      await launch(page, 'Stats', 'stats');
      await page.locator('[data-f="all-relays"]').click();
      await page.locator('.relay-stats [data-f="open-relay"]').first().click();
      await visible(page, 'relay').locator('.relayhead').waitFor();
      await page
        .locator('.pane:has(.tab.active[data-view^="relay"]) > .strip')
        .getByTitle('Tile menu', { exact: true })
        .click();
      await items(page, 'Close tile').waitFor();
      assert.equal(
        await items(page, 'Copy the relay address').count(),
        0,
        'relay tile menu has a second Copy the relay address',
      );
    },
  ],
  [
    'accounts',
    signedIn,
    async (page) => {
      await launch(page, 'Accounts', 'account');
      const row = visible(page, 'account').locator('.arow').first();
      await row.waitFor();
      assert.equal(
        await row.getByRole('button', { name: 'Profile', exact: true }).count(),
        0,
        'account row has a Profile button beside the face',
      );
    },
  ],
  [
    'wallet-welcome',
    signedOut,
    async (page) => {
      await launch(page, 'Wallet', 'wallet');
      const welcome = visible(page, 'wallet').locator('.wfirst');
      await welcome.waitFor();
      assert.equal(await welcome.locator('button').count(), 1, 'wallet welcome has dead buttons');
    },
  ],
  [
    'send-waiting',
    slowSend,
    async (page) => {
      await post(page, 'buttons check');
      // On a phone Post covers Home; Back keeps the draft and shows the waiting post in Home, where the owner saw it.
      if (await page.locator('.post-layer:visible').count()) await page.keyboard.press('Escape');
      await page.locator('.home-draft:visible, .cdraft:visible').first().waitFor();
      assert.equal(
        await page.getByRole('button', { name: 'Copy send log', exact: true }).count(),
        0,
        'a waiting post has Copy send log',
      );
    },
  ],
  [
    'about-report',
    slowSend,
    async (page) => {
      await post(page, 'buttons check');
      await page.locator('.brand').click();
      await page.getByRole('menuitem', { name: /^About lava89/ }).click();
      const entry = visible(page, 'settings').locator('[data-entry="about"]');
      await entry.getByRole('button', { name: 'Copy for a report', exact: true }).click();
      await entry.getByRole('button', { name: 'Copied', exact: true }).waitFor();
      const text = await page.evaluate(() => sessionStorage.getItem('copied') ?? '');
      assert.ok(text.startsWith('lava89 '), text);
      assert.ok(text.includes('lava89 post timing'), `report without the send log: ${text}`);
      assert.ok(!text.includes('buttons check'), 'report carries the note text');
    },
  ],
];

process.env.TMPDIR = browserTmp(resolve(process.env.TMPDIR ?? '../tmp/temp'));
const server = spawn(process.execPath, [
  'scripts/serve.ts',
  '--port=0',
  '--test-relay=ws://127.0.0.1:1',
]);
let browser: Browser | undefined;
const failed: string[] = [];
try {
  const base = await new Promise<string>((done, fail) => {
    server.stdout.once('data', (data) => done(String(data).trim()));
    server.once('error', fail);
    server.once('exit', (code) => fail(new Error(`server exited ${code}`)));
  });
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox'],
  });
  for (const width of [390, 1440])
    for (const [name, mock, act] of scenes) {
      if (only && name !== only) continue;
      const ctx = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        serviceWorkers: 'block',
        locale: 'en-US',
      });
      try {
        await ctx.route('**/*', (route) =>
          route.request().url().startsWith(base)
            ? route.continue()
            : route.fulfill({ status: 204 }),
        );
        await ctx.routeWebSocket('**/*', (socket) => socket.close());
        await ctx.addInitScript((mock) => {
          localStorage.setItem('lkjstr:mock', mock);
          localStorage.setItem('lkjstr:settings', JSON.stringify({ language: 'en' }));
          // The clipboard as the page sees it: both ways lava89 writes land in sessionStorage.
          const keep = (text: string) => sessionStorage.setItem('copied', text);
          Object.defineProperty(navigator, 'clipboard', {
            value: {
              writeText: async (text: string) => keep(text),
              write: async (list: ClipboardItem[]) =>
                keep(await (await list[0]!.getType('text/plain')).text()),
            },
          });
        }, mock);
        const page = await ctx.newPage();
        page.setDefaultTimeout(15000);
        await page.goto(base);
        // Signed out on a phone, lava89 opens on Documentation, which has no notes.
        await page
          .locator(mock === signedOut ? '.view:visible' : '.note')
          .first()
          .waitFor();
        try {
          await act(page);
        } finally {
          if (shots) await page.screenshot({ path: `${shots}/${name}-${width}.png` });
        }
        console.log(`ok buttons ${name} ${width}`);
      } catch (error) {
        failed.push(`${name} ${width}: ${String(error).split('\n')[0]}`);
      } finally {
        await ctx.close();
      }
    }
} finally {
  await browser?.close();
  server.kill();
  if (server.exitCode === null) await once(server, 'exit');
}
if (failed.length) {
  console.error(failed.join('\n'));
  process.exit(1);
}
console.log('ok buttons');
