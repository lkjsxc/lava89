import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const out = process.env.PROFILE_MORE_SHOTS ?? process.env.PROFILE_WRAP_SHOTS;
if (out) mkdirSync(out, { recursive: true });
const server = spawn(process.execPath, ['scripts/serve.ts', '--port=0'], { stdio: 'pipe' });
let browser;
const names = {
  en: [
    'Posts',
    'Replies',
    'Reposts',
    'Reactions',
    'Media',
    'Articles',
    'Lists',
    'All',
    'Relays',
    'Zaps',
    'Napplets',
  ],
  ja: [
    '投稿',
    '返信',
    'リポスト',
    'リアクション',
    'メディア',
    '記事',
    'リスト',
    'すべて',
    'リレー',
    'Zap',
    'ナプレット',
  ],
};
try {
  const [data] = await once(server.stdout, 'data');
  const base = String(data).trim();
  browser = await chromium.launch({
    args: ['--no-sandbox'],
    ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
  });
  for (const width of [390, 1440])
    for (const theme of ['light', 'dark'])
      for (const lang of ['en', 'ja']) {
        const context = await browser.newContext({
          viewport: { width, height: width === 390 ? 844 : 900 },
          colorScheme: theme,
          locale: lang === 'ja' ? 'ja-JP' : 'en-US',
          serviceWorkers: 'block',
        });
        try {
          await context.route('**/*', (route) =>
            route.request().url().startsWith(base)
              ? route.continue()
              : route.fulfill({ status: 204 }),
          );
          await context.routeWebSocket('**/*', (socket) => socket.close());
          await context.addInitScript(
            ({ theme, lang }) => {
              if (localStorage.getItem('profile-more-seeded')) return;
              localStorage.setItem('profile-more-seeded', '1');
              const put = (key, value) =>
                localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
              put('mock', { live: false });
              put('settings', { theme, language: lang });
              put('layout:main', {
                type: 'pane',
                id: 'profile-more',
                tabs: ['profile'],
                active: 'profile',
              });
              const pubkey = Array.from({ length: 64 }, (_, i) =>
                ((14 + i * 13 + ((5 * i) % 11)) % 16).toString(16),
              ).join('');
              put('view:main1:profile', { pubkey, show: 'posts' });
            },
            { theme, lang },
          );
          const page = await context.newPage();
          page.setDefaultTimeout(10000);
          const errors = [];
          page.on('pageerror', (e) => errors.push(e.message));
          await page.goto(base);
          const view = page.locator('.view[data-kind="profile"]:visible');
          const bar = view.locator('.pkinds');
          const tabs = bar.getByRole('tab');
          await bar.waitFor();
          assert.deepEqual(await tabs.allTextContents(), names[lang]);
          const shape = await bar.evaluate((e) => ({
            horizontal: e.scrollWidth > e.clientWidth,
            vertical: e.scrollHeight > e.clientHeight + 1,
          }));
          assert.equal(shape.horizontal, false);
          assert.equal(shape.vertical, false);
          if (width === 390)
            assert(
              await bar.evaluate((e) => new Set([...e.children].map((x) => x.offsetTop)).size > 1),
            );
          const shot = async (name) => {
            await page.waitForTimeout(120);
            if (out)
              await page.screenshot({ path: join(out, `${name}-${width}-${theme}-${lang}.png`) });
          };
          await shot('posts');
          await tabs.nth(8).click();
          await view.locator('.profile-relay').first().waitFor();
          assert.equal(await view.locator('.profile-relay').count(), 3);
          assert.equal(await view.locator('.ppins').count(), 0);
          await shot('relays');
          await tabs.nth(9).click();
          await view.locator('.profile-zap-row').first().waitFor();
          assert.equal(await view.locator('.profile-zap-row').count(), 2);
          assert.equal(await view.locator('.ppins').count(), 0);
          await shot('zaps-received');
          await view.locator('.profile-zap-chips button').nth(1).click();
          await view.locator('.profile-zap-row').first().waitFor();
          assert.equal(
            await view.locator('.profile-zap-chips button').nth(1).getAttribute('aria-pressed'),
            'true',
          );
          await shot('zaps-sent');
          await tabs.nth(10).click();
          await view.locator('.profile-napplet').first().waitFor();
          assert.equal(await view.locator('.ppins').count(), 0);
          await shot('napplets');
          await tabs.nth(10).focus();
          await page.keyboard.press('Home');
          for (let i = 0; i < 11; i++) {
            if (i) await page.keyboard.press('ArrowRight');
            assert.equal(await tabs.nth(i).evaluate((e) => e === document.activeElement), true);
            assert(
              await tabs.nth(i).evaluate((e) => {
                const item = e.getBoundingClientRect();
                const parent = e.parentElement.getBoundingClientRect();
                return item.left >= parent.left - 1 && item.right <= parent.right + 1;
              }),
            );
          }
          await page.keyboard.press('ArrowRight');
          assert.equal(await tabs.nth(0).evaluate((e) => e === document.activeElement), true);
          await page.keyboard.press('ArrowLeft');
          assert.equal(await tabs.nth(10).evaluate((e) => e === document.activeElement), true);
          await page.reload();
          await view.locator('.profile-napplet').first().waitFor();
          assert.equal(await tabs.nth(10).getAttribute('aria-selected'), 'true');
          assert.deepEqual(errors, []);
          console.log(`profile-more ${width} ${theme} ${lang}: ok`);
        } finally {
          await context.close();
        }
      }
} finally {
  await browser?.close();
  server.kill();
}
