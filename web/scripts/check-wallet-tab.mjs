// The native Wallet tab on the mock engine (lead brief, 2026-12-03, coverage item 27).
// node scripts/check-wallet-tab.mjs [--out=DIR] [--sheet=FILE] [--dist=DIR]   (build first: node scripts/build.ts)
// Every fixture state and signer, at 390 and 1440 px, light and dark: no sideways scroll, nothing outside the tile,
// every control reachable with Tab, Enter and Space on the drawn-off money buttons send nothing, refresh sends only
// a refresh. Japanese is measured for the states that carry the most words. --sheet writes the contact sheet.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { walletAddressJourneys } from './check-wallet-address-journeys.mjs';
import { walletJourneys } from './check-wallet-journeys.mjs';
import { walletPayJourneys } from './check-wallet-pay-journeys.mjs';
import { walletWithdrawJourneys } from './check-wallet-withdraw-journeys.mjs';

const here = new URL('..', import.meta.url).pathname;
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const out = arg('out') ?? `${here}../tmp/wallet-tab`;
const sheet = arg('sheet');
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
mkdirSync(out, { recursive: true });
const MONEY = ['wallet-receive', 'wallet-send'];
const SCOPES = ['wallet-scope-activity', 'wallet-scope-mints'];
const READY = [...SCOPES, 'wallet-refresh', 'wallet-receive', 'wallet-send', 'wallet-more'];
const CASES = [
  { name: 'ready', accounts: 'none', launch: true, tag: 'signedOut', want: ['wallet-sign-in'] },
  { name: 'loading', want: [...SCOPES, 'wallet-refresh'] },
  { name: 'setup', want: [...SCOPES, 'wallet-refresh', 'wallet-setup'] },
  {
    name: 'ready',
    want: READY,
  },
  {
    name: 'partial',
    want: READY,
  },
  {
    name: 'refreshing',
    want: READY,
  },
  {
    name: 'noMints',
    want: READY,
  },
  {
    name: 'working',
    want: READY,
  },
  { name: 'failed', want: [...SCOPES, 'wallet-refresh'] },
  {
    name: 'ready',
    signer: 'remote',
    tag: 'remote',
    want: READY,
  },
  { name: 'ready', signer: 'extension', tag: 'extension', want: [] },
  { name: 'ready', signer: 'none', tag: 'readonly', want: [] },
];
const only = arg('only');
const WORDY = ['ready', 'partial', 'setup', 'failed'];
const server = spawn(
  process.execPath,
  [
    `${here}scripts/serve.ts`,
    '--port=0',
    '--test-relay=ws://127.0.0.1:1',
    ...(arg('dist') ? [`--dist=${arg('dist')}`] : []),
  ],
  { stdio: 'pipe' },
);
const base = await new Promise((done, fail) => {
  server.stdout?.once('data', (d) => done(String(d).trim()));
  server.once('error', fail);
});
const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
const shots = [];
const failures = [];

async function open(c, width, theme, lang) {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 600 ? 700 : 760 },
    colorScheme: theme,
    locale: lang === 'ja' ? 'ja-JP' : 'en-US',
    hasTouch: width < 600,
  });
  await ctx.route('**/*', (r) =>
    r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
  );
  await ctx.routeWebSocket('**/*', (x) => x.close());
  await ctx.addInitScript(
    ([mock, layout, language]) => {
      localStorage.setItem('lkjstr:mock', mock);
      localStorage.setItem('lkjstr:settings', JSON.stringify({ language }));
      if (layout) localStorage.setItem('lkjstr:layout:main', layout);
      window.__posts = [];
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (msg, ...rest) {
        if (msg && typeof msg.t === 'string' && msg.t.startsWith('wallet.'))
          window.__posts.push(msg);
        return post.call(this, msg, ...rest);
      };
    },
    [
      JSON.stringify({
        live: false,
        wallet: c.name,
        ...(c.signer ? { signer: c.signer } : {}),
        ...(c.accounts ? { accounts: c.accounts } : {}),
      }),
      c.launch
        ? ''
        : JSON.stringify({ type: 'pane', id: 'wallet-check', tabs: ['wallet'], active: 'wallet' }),
      lang,
    ],
  );
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  await page.goto(base);
  if (c.launch) {
    // As a reader opens it: the New tab page, found by its name.
    const newTab = lang === 'ja' ? '新しいタブ' : 'New tab';
    await page.getByRole('button', { name: newTab, exact: true }).first().click();
    const name = lang === 'ja' ? 'ウォレット' : 'Wallet';
    const launcher = page.locator('.launcher:visible');
    await launcher.getByRole('searchbox').fill(name);
    await launcher.locator('.ncard > b').getByText(name, { exact: true }).click();
  }
  await page.locator('.walletv').waitFor();
  await page
    .locator(
      c.name === 'loading'
        ? '.walletv[data-phase="loading"]'
        : '.walletv[data-phase]:not([data-phase="loading"])',
    )
    .waitFor();
  return { ctx, page };
}
const geometry = () => {
  const view = document.querySelector('.walletv');
  const box = view.getBoundingClientRect();
  const header = view.querySelector('.hub-header:not([hidden])')?.getBoundingClientRect();
  const body = view.querySelector('.wbody').getBoundingClientRect();
  const outside = [...view.querySelectorAll('*')].filter((n) => {
    const r = n.getBoundingClientRect();
    return r.width > 0 && (r.right > box.right + 0.5 || r.left < box.left - 0.5);
  });
  return {
    page: document.documentElement.scrollWidth - innerWidth,
    view: view.scrollWidth - view.clientWidth,
    headerOffset: header ? Math.abs(header.left - body.left) : 0,
    headerWidth: header ? Math.abs(header.width - body.width) : 0,
    outside: outside.map((n) => n.className || n.tagName).slice(0, 5),
    text: view.textContent,
    focusable: [...view.querySelectorAll('[data-f^="wallet-"]')]
      .filter((n) => !n.closest('[hidden]') && n.getBoundingClientRect().width > 0)
      .map((n) => n.dataset.f),
  };
};
async function tabThrough(page, want) {
  const seen = new Set();
  await page.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < 60 && want.some((w) => !seen.has(w)); i++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => document.activeElement?.dataset?.f);
    if (f) seen.add(f);
  }
  return seen;
}
async function check(c, width, theme, lang, pic) {
  const label = `${c.tag ?? c.name} ${width} ${theme} ${lang}`;
  const { ctx, page } = await open(c, width, theme, lang);
  try {
    const g = await page.evaluate(geometry);
    assert.ok(g.page <= 0, `${label}: page scrolls sideways by ${g.page}px`);
    assert.ok(g.view <= 0, `${label}: tile scrolls sideways by ${g.view}px`);
    assert.deepEqual(g.outside, [], `${label}: content outside the tile`);
    assert.ok(g.headerOffset < 1 && g.headerWidth < 1, `${label}: header matches body measure`);
    assert.ok(!/\{\w+\}|undefined|\[object/.test(g.text), `${label}: unfilled words`);
    assert.deepEqual([...g.focusable].sort(), [...c.want].sort(), `${label}: controls drawn`);
    const seen = await tabThrough(page, c.want);
    for (const w of c.want) assert.ok(seen.has(w), `${label}: ${w} is not reachable with Tab`);
    for (const f of c.want.filter((w) => MONEY.includes(w))) {
      const el = page.locator(`[data-f="${f}"]`);
      assert.equal(
        await el.getAttribute('aria-expanded'),
        'false',
        `${label}: initially collapsed`,
      );
      await el.focus();
      await page.keyboard.press('Enter');
      assert.equal(await el.getAttribute('aria-expanded'), 'true');
      await page.keyboard.press('Space');
      assert.equal(await el.getAttribute('aria-expanded'), 'false');
    }
    const posts = await page.evaluate(() => window.__posts);
    assert.deepEqual(
      posts.filter((m) => m.t === 'wallet.command'),
      [],
      `${label}: a command left the tab`,
    );
    if (c.want.includes('wallet-refresh')) {
      const refresh = page.locator('[data-f="wallet-refresh"]');
      if ((await refresh.getAttribute('aria-disabled')) === 'false') {
        await refresh.click();
        const cmds = (await page.evaluate(() => window.__posts)).filter(
          (m) => m.t === 'wallet.command',
        );
        assert.deepEqual(
          cmds.map((m) => m.command),
          [{ type: 'refresh' }],
          `${label}: refresh sends one refresh`,
        );
      }
    }
    assert.ok(
      (await page.evaluate(() => window.__posts.filter((m) => m.t === 'wallet.watch').length)) <=
        (c.signer === 'extension' || c.signer === 'none' ? 0 : 1),
      `${label}: watches`,
    );
    if (pic)
      shots.push({
        label: `${c.tag ?? c.name}`,
        width,
        theme,
        png: await page.screenshot({ type: 'png' }),
      });
  } catch (e) {
    failures.push(
      e instanceof Error
        ? e.message
            .split('\n')
            .slice(0, only ? 12 : 1)
            .join('\n')
        : String(e),
    );
    await page
      .screenshot({ path: `${out}/FAIL-${label.replaceAll(' ', '-')}.png` })
      .catch(() => {});
  } finally {
    await ctx.close();
  }
}
for (const c of CASES.filter((c) => !only || (c.tag ?? c.name) === only))
  for (const width of [390, 1440])
    for (const theme of ['light', 'dark']) {
      await check(c, width, theme, 'en', true);
      if (!c.signer && WORDY.includes(c.name) && theme === 'light')
        await check(c, width, theme, 'ja', false);
    }
if (!only) {
  await walletJourneys({ open, geometry, shots, failures });
  await walletPayJourneys({ open, geometry, shots: [], failures });
  await walletWithdrawJourneys({ open, geometry, shots: [], failures });
}
if (only === 'pay') await walletPayJourneys({ open, geometry, shots, failures });
if (only === 'withdraw') await walletWithdrawJourneys({ open, geometry, shots, failures });
if (only === 'address') await walletAddressJourneys({ open, geometry, shots, failures });

if (sheet) {
  const page = await browser.newPage({ viewport: { width: 1960, height: 800 } });
  const cell = (s) =>
    `<figure class="w${s?.width}"><img src="data:image/png;base64,${s?.png.toString('base64')}"></figure>`;
  const rows = [...new Set(shots.map((s) => s.label))].map((label) => {
    const pick = (w, t) => shots.find((s) => s.label === label && s.width === w && s.theme === t);
    return `<section><h2>${label}</h2>${cell(pick(390, 'light'))}${cell(pick(390, 'dark'))}${cell(pick(1440, 'light'))}${['pay', 'withdraw', 'address'].includes(only) ? '' : cell(pick(1440, 'dark'))}</section>`;
  });
  await page.setContent(
    `<style>body{margin:8px;font:13px system-ui;background:#888}section{display:flex;gap:8px;align-items:flex-start;margin-bottom:8px}h2{width:80px;margin:0;font-size:13px}figure{margin:0}img{display:block;border:1px solid #666}.w390 img{width:244px}.w1440 img{width:720px}</style>${rows.join('')}`,
  );
  await page.screenshot({ path: sheet, fullPage: true });
  await page.close();
}
await browser.close();
server.kill();
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log(`ok wallet-tab ${CASES.length} states, 390 and 1440, light and dark`);
