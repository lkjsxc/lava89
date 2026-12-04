import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const baseline = process.argv.includes('--baseline');
const out = process.env.PROFILE_WRAP_SHOTS;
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
const cases = [
  { width: 390, height: 844, lang: 'en', theme: 'light' },
  { width: 390, height: 844, lang: 'ja', theme: 'light' },
  { width: 390, height: 844, lang: 'en', theme: 'dark' },
  { width: 1440, height: 900, lang: 'en', theme: 'light' },
  { width: 1440, height: 900, lang: 'en', theme: 'light', narrow: true },
];

const measure = (bar) =>
  bar.evaluate((el) => {
    const bounds = el.getBoundingClientRect();
    const items = [...el.querySelectorAll('button')].map((button) => {
      const rect = button.getBoundingClientRect();
      return {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        focus: button.matches(':focus-visible'),
        outline: getComputedStyle(button).outlineStyle,
      };
    });
    const rows = [...new Set(items.map((item) => Math.round(item.top)))];
    return {
      width: bounds.width,
      top: bounds.top,
      bottom: bounds.bottom,
      left: bounds.left,
      right: bounds.right,
      rows: rows.length,
      visibleRows: rows.filter((top) => top >= bounds.top - 1 && top < bounds.bottom - 1).length,
      items,
      x: el.scrollLeft,
      y: el.scrollTop,
      scrollWidth: el.scrollWidth,
      scrollHeight: el.scrollHeight,
      clientWidth: el.clientWidth,
      clientHeight: el.clientHeight,
      fade: el.dataset.fade,
      overflow: getComputedStyle(el).overflowX,
    };
  });

const fullyVisible = (m, i) => m.items[i].top >= m.top - 1 && m.items[i].bottom <= m.bottom + 1;

async function swipe(page, bar) {
  const box = await bar.boundingBox();
  const session = await page.context().newCDPSession(page);
  const x = box.x + box.width / 2;
  const y = box.y + box.height - 14;
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y }],
  });
  for (let i = 1; i <= 8; i++) {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: y - 10 * i }],
    });
    await page.waitForTimeout(25);
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await session.detach();
}

try {
  const [data] = await once(server.stdout, 'data');
  const base = String(data).trim();
  browser = await chromium.launch({
    args: ['--no-sandbox'],
    ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
  });
  for (const scene of cases) {
    const { width, height, lang, theme, narrow } = scene;
    const label = narrow ? 'narrow' : `${width}-${theme}-${lang}`;
    const context = await browser.newContext({
      viewport: { width, height },
      colorScheme: theme,
      locale: lang === 'ja' ? 'ja-JP' : 'en-US',
      hasTouch: !!narrow,
      serviceWorkers: 'block',
    });
    try {
      await context.route('**/*', (route) =>
        route.request().url().startsWith(base) ? route.continue() : route.fulfill({ status: 204 }),
      );
      await context.routeWebSocket('**/*', (socket) => socket.close());
      await context.addInitScript(({ theme, lang, narrow }) => {
        if (localStorage.getItem('profile-wrap-seeded')) return;
        localStorage.setItem('profile-wrap-seeded', '1');
        const put = (key, value) => localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
        put('mock', { live: false });
        put('settings', { theme, language: lang });
        const pane = (id, kind) => ({ type: 'pane', id, tabs: [kind], active: kind });
        const profile = pane('wrap-test', 'profile');
        put(
          'layout:main',
          narrow
            ? {
                type: 'split',
                id: 'wrap-split',
                dir: 'row',
                children: [profile, pane('other', 'home')],
                sizes: [0.12, 0.88],
              }
            : profile,
        );
        const pubkey = Array.from({ length: 64 }, (_, i) =>
          ((7 + i * 13 + ((4 * i) % 11)) % 16).toString(16),
        ).join('');
        put('view:main1:profile', { pubkey, show: narrow ? 'all' : 'posts' });
      }, scene);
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
      await page.waitForTimeout(250);
      if (!narrow) await tabs.nth(3).click();
      else await bar.scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      if (out) {
        await page.screenshot({ path: join(out, `${baseline ? 'before' : 'after'}-${label}.png`) });
        if (narrow) {
          const pane = view.locator(
            'xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " pane ")][1]',
          );
          await pane.screenshot({
            path: join(out, `${baseline ? 'before' : 'after'}-narrow-tile.png`),
          });
        }
      }
      if (baseline) continue;
      const m = await measure(bar);
      console.log(
        label,
        JSON.stringify({
          width: m.width,
          rows: m.rows,
          visibleRows: m.visibleRows,
          y: m.y,
          scrollHeight: m.scrollHeight,
          clientHeight: m.clientHeight,
        }),
      );
      assert.equal(m.x, 0);
      assert.equal(m.scrollWidth, m.clientWidth, 'no sideways overflow');
      assert.equal(m.overflow, 'hidden');
      if (narrow) {
        assert(
          m.rows > 4 && m.scrollHeight > m.clientHeight,
          'narrow tile must scroll after 4 rows',
        );
        assert.equal(m.visibleRows, 4);
        assert(fullyVisible(m, 7), 'selected All revealed on open');
        assert.equal(m.fade, m.y + m.clientHeight < m.scrollHeight - 1 ? 'both' : 'top');
        await bar.evaluate((el) => {
          el.scrollTop = 0;
        });
        await page.waitForFunction(
          () => document.querySelector('.profile-kinds')?.dataset.fade === 'bottom',
        );
        await bar.evaluate((el) => {
          el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
        });
        await page.waitForFunction(
          () => document.querySelector('.profile-kinds')?.dataset.fade === 'both',
        );
        await page.setViewportSize({ width: 2200, height });
        await page.waitForFunction(() => {
          const el = document.querySelector('.profile-kinds');
          return el && el.scrollHeight === el.clientHeight && !el.dataset.fade;
        });
        await page.setViewportSize({ width, height });
        await page.waitForFunction(
          () => document.querySelector('.profile-kinds')?.dataset.fade === 'bottom',
        );
      } else {
        assert.equal(m.fade, undefined, 'no fade when rows fit');
        assert.equal(m.rows, width === 1440 ? 1 : 3);
        assert.equal(m.scrollHeight, m.clientHeight, 'no vertical scroll when rows fit');
        assert(m.items.every((item) => item.left >= m.left - 1 && item.right <= m.right + 1));
      }
      // Left/Right traverse DOM order, including row boundaries; Home/End reveal focused tabs.
      await tabs.nth(narrow ? 7 : 3).focus();
      await page.keyboard.press('Home');
      for (let i = 0; i < 11; i++) {
        if (i) await page.keyboard.press('ArrowRight');
        const current = await measure(bar);
        assert(current.items[i].focus && current.items[i].outline === 'solid', `focus ring ${i}`);
        assert(fullyVisible(current, i), `focused tab ${i} is visible`);
      }
      await page.keyboard.press('ArrowRight');
      assert((await measure(bar)).items[0].focus);
      await page.keyboard.press('ArrowLeft');
      assert((await measure(bar)).items[10].focus);
      await page.keyboard.press('Home');
      await page.keyboard.press('End');
      assert((await measure(bar)).items[10].focus);
      if (!narrow) {
        for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('Enter');
        assert.equal(await tabs.nth(7).getAttribute('aria-selected'), 'true');
      }
      // State must survive a genuine reload, not an init script rewriting it.
      await page.reload();
      await bar.waitFor();
      await page.waitForTimeout(200);
      assert.equal(await tabs.nth(7).getAttribute('aria-selected'), 'true');
      assert(fullyVisible(await measure(bar), 7));
      assert.equal((await measure(bar)).fade, narrow ? 'both' : undefined);
      if (narrow) {
        await bar.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await bar.evaluate((el) => {
          el.scrollTop = el.scrollHeight;
        });
        await view.locator('.note').first().waitFor();
        const before = await view.evaluate((el) => el.scrollTop);
        await swipe(page, bar);
        // A fractional end offset can latch the first touch to the inner strip.
        // The next gesture at the exact end must chain to the surrounding feed.
        if ((await view.evaluate((el) => el.scrollTop)) <= before + 5) {
          await page.waitForTimeout(150);
          await swipe(page, bar);
        }
        await page.waitForFunction(
          ({ before }) => {
            const view = document.querySelector('.view[data-kind="profile"]');
            return view && view.scrollTop > before + 5;
          },
          { before },
        );
        const after = await view.evaluate((el) => el.scrollTop);
        assert(fullyVisible(await measure(bar), 10), 'nested bar stays at its end');
        console.log('touch chaining', before, '->', after);
      }
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log(baseline ? 'ok profile baseline captures' : 'ok profile wrap browser');
} finally {
  await browser?.close();
  server.kill();
}
