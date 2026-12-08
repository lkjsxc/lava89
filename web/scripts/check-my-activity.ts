import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { type Browser, chromium } from 'playwright-core';
import { SECOND, SELF } from '../src/engine/mock/people.ts';
import { browserTmp } from './browser-tmp.ts';

const pane = { type: 'pane', id: 'read', tabs: ['home', 'new'], active: 'new' };
const words = {
  en: {
    home: 'Home',
    bookmarks: 'Bookmarks',
    profile: 'My profile',
    activity: 'My activity',
    follows: 'Follows & mutes',
    privateMute: 'Updated your mute list (private)',
    footer: 'Shows what your relays returned and this device recorded.',
  },
  ja: {
    home: 'ホーム',
    bookmarks: 'ブックマーク',
    profile: '自分のプロフィール',
    activity: '自分の行動履歴',
    follows: 'フォロー・ミュート',
    privateMute: 'ミュートリストを更新した（非公開）',
    footer: 'リレーから取得できた分とこの端末の記録を表示しています。',
  },
};
const report = process.env.LAVA89_MENU_SHOTS;
if (report) mkdirSync(report, { recursive: true });
process.env.TMPDIR = browserTmp(resolve(process.env.TMPDIR ?? '../tmp/temp'));
const server = spawn(process.execPath, [
  'scripts/serve.ts',
  '--port=0',
  '--test-relay=ws://127.0.0.1:1',
]);
let browser: Browser | undefined;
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
  for (const width of [390, 1440]) {
    for (const language of ['en', 'ja'] as const) {
      for (const theme of ['light', 'dark'] as const) {
        const ctx = await browser.newContext({
          viewport: { width, height: width === 390 ? 844 : 900 },
          serviceWorkers: 'block',
        });
        try {
          const errors: string[] = [];
          await ctx.route('**/*', (route) =>
            route.request().url().startsWith(base)
              ? route.continue()
              : route.fulfill({ status: 204 }),
          );
          await ctx.routeWebSocket('**/*', (socket) => socket.close());
          await ctx.addInitScript(
            ({ pane, language, theme, account, other }) => {
              localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false }));
              localStorage.setItem(
                'lkjstr:settings',
                JSON.stringify({ language, theme, relativeTime: true }),
              );
              if (!localStorage.getItem('lkjstr:layout:main'))
                localStorage.setItem('lkjstr:layout:main', JSON.stringify(pane));
              localStorage.setItem(
                `lkjstr:my-activity:${account}`,
                JSON.stringify([
                  { verb: 'privateMute', at: Date.now() - 60000 },
                  { verb: 'follow', at: Date.now() - 120000, pubkey: other },
                  { verb: 'zap', at: Date.now() - 180000, pubkey: other },
                ]),
              );
            },
            { pane, language, theme, account: SELF.author.pubkey, other: SECOND.author.pubkey },
          );
          const page = await ctx.newPage();
          page.setDefaultTimeout(10000);
          page.on('pageerror', (error) => errors.push(error.message));
          await page.goto(base);
          const cards = page.locator('.view[data-kind="new"]:visible .ncard');
          const w = words[language];
          await cards.filter({ hasText: w.profile }).waitFor();
          // Home leads; the reader's own two cards follow Bookmarks.
          const titles = await cards.locator('b').allTextContents();
          assert.equal(titles[0], w.home);
          const own = titles.indexOf(w.bookmarks) + 1;
          assert.ok(own > 0 && titles[own]?.endsWith(w.profile), titles.join(' | '));
          assert.equal(titles[own + 1], w.activity);
          await page.waitForFunction(() =>
            [...document.querySelectorAll('.my-profile-card-avatar')].some(
              (el) => el.getBoundingClientRect().width === 20,
            ),
          );
          if (report)
            await page.screenshot({ path: `${report}/launcher-${width}-${theme}-${language}.png` });
          await cards.nth(own + 1).click();
          const view = page.locator('.view[data-kind="my-activity"]:visible');
          await view.getByText(w.privateMute, { exact: true }).waitFor();
          await view.getByText(w.footer, { exact: true }).waitFor();
          if (report)
            await page.screenshot({ path: `${report}/activity-${width}-${theme}-${language}.png` });
          await view.getByRole('button', { name: w.follows, exact: true }).click();
          assert.equal(await view.locator('.my-activity-row').count(), 2);
          assert.equal(
            await view
              .getByRole('button', { name: w.follows, exact: true })
              .getAttribute('aria-pressed'),
            'true',
          );
          await view.locator('button.my-activity-row').click();
          await page.locator('.view[data-kind="profile"]:visible').waitFor();
          assert.deepEqual(errors, []);
        } finally {
          await ctx.close();
        }
      }
    }
  }
  console.log('ok account launcher and activity at 390/1440, both languages and themes');
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'close');
    server.kill();
    await closed;
  }
}
