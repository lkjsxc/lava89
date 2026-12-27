// Menus that held one item (lead, after owner Post 196288): a ⋯ that opens a single choice is a press too many. At
// 390 and 1440 px on the mock engine this check fails if one is back: a direct message's ⋯ (only Copy text, now the
// button itself) and a conversation head's ⋯ (only Add a person, now the button itself). It also presses the new
// buttons, and reads the ⋯ of a zap in Notifications, which came back when a zap could be answered (Post 418302).
// LAVA89_MENU_SHOTS=dir keeps a picture of each scene. Failures are collected, so a run on an older build
// lists every menu it still has.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';
import { privateScene } from './shots-dm-fixture.ts';

const shots = process.env.LAVA89_MENU_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const signedIn = '{"live":false}';
const visible = (page: Page, kind: string) => page.locator(`.view[data-kind="${kind}"]:visible`);

async function conversation(page: Page) {
  await privateScene(page, 'list', 'en');
  await page.keyboard.press('Alt+Shift+M');
  const inbox = visible(page, 'messages');
  await inbox.locator('.list .chan .name').first().click();
  const view = visible(page, 'message');
  await view.locator('.dm-note').first().waitFor();
  return view;
}

/** A zap's line: its time opens the moment, and its ⋯ holds what a zap can be answered with, never one item. */
async function zapLine(page: Page, row: ReturnType<Page['locator']>) {
  await row.waitFor();
  assert.equal(await row.locator('.tmoment').count(), 1, 'zap has no time button');
  await row.getByRole('button', { name: 'More', exact: true }).click();
  const items = await page.locator('.menu:visible').getByRole('menuitem').allTextContents();
  for (const item of [/^Open this zap/, /^Zap /, /^Copy link/, /^Mute /])
    assert(
      items.some((text) => item.test(text)),
      `${item} is not in a zap's ⋯: ${items}`,
    );
  await page.keyboard.press('Escape');
}

const only = process.env.ONLY;
const scenes: [string, (page: Page) => Promise<void>][] = [
  [
    'dm-message',
    async (page) => {
      const view = await conversation(page);
      const note = view.locator('.dm-note').first();
      await note.hover();
      const tools = note.locator('.dm-tools');
      assert.equal(
        await tools.getByRole('button', { name: 'More', exact: true }).count(),
        0,
        'message has a ⋯',
      );
      const text = (await note.locator('.text').innerText()).trim();
      await tools.getByRole('button', { name: 'Copy text', exact: true }).click();
      await page.waitForFunction(() => sessionStorage.getItem('copied'));
      assert.equal((await page.evaluate(() => sessionStorage.getItem('copied')))?.trim(), text);
    },
  ],
  [
    'dm-head',
    async (page) => {
      const head = (await conversation(page)).locator('.dm-head');
      assert.equal(
        await head.getByRole('button', { name: 'More', exact: true }).count(),
        0,
        'head has a ⋯',
      );
      await head.getByRole('button', { name: 'Add a person', exact: true }).click();
      await page.locator('.dm-picker input').waitFor();
    },
  ],
  [
    'zap-notification',
    async (page) => {
      await page.keyboard.press('g');
      await page.keyboard.press('n');
      await zapLine(
        page,
        visible(page, 'notifications').locator('.notif[data-type="zap"] .nfaces').first(),
      );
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
    for (const [name, act] of scenes) {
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
        }, signedIn);
        const page = await ctx.newPage();
        page.setDefaultTimeout(15000);
        await page.goto(base);
        // Signed out on a phone, lava89 opens on Documentation, which has no notes.
        await page.locator('.note').first().waitFor();
        try {
          await act(page);
        } finally {
          if (shots) await page.screenshot({ path: `${shots}/${name}-${width}.png` });
        }
        console.log(`ok menus ${name} ${width}`);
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
console.log('ok menus');
