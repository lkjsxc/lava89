// Acceptance captures of the settings slice (docs/design.md "Muted notes", "Stats", "Settings"): mutes with public and
// private rows and the add form, a muted reply and a muted profile shown on purpose, the Stats main page and All
// relays, the sync switch normal and unavailable; at 390x844 and 1440x900, English and Japanese, from the mock.
// node scripts/shots-settings-ui.ts [--out=DIR]  writes DIR/<scene>-<width>-<lang>.png and DIR/sheet.png
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { type Browser, chromium, type Page } from 'playwright-core';
import { en } from '../src/shared/strings-en.ts';
import { ja } from '../src/shared/strings-ja.ts';
import { browserTmp } from './browser-tmp.ts';

const here = new URL('..', import.meta.url).pathname;
process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? `${here}../tmp/temp`);
const arg = (name: string): string | undefined =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const out = arg('out') ?? `${here}../tmp/settings-ui`;
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const SIZES = [
  [390, 844],
  [1440, 900],
] as const;
const only = arg('only')?.split(',');
const SCENES = [
  'mutes',
  'muted-reply',
  'muted-profile',
  'stats-main',
  'stats-relays',
  'sync-on',
  'sync-off',
] as const;
mkdirSync(out, { recursive: true });

type Words = typeof en;
const check = (ok: boolean, why: string): void => {
  if (!ok) throw new Error(why);
};
const view = (kind: string): string => `.view[data-kind="${kind}"]:visible`;

/** A view from the New tab page, as a reader would open it. */
async function launch(page: Page, word: string, kind: string): Promise<void> {
  await page.keyboard.press('Alt+Shift+N');
  await page.keyboard.type(word);
  await page.locator('.ncard > b').getByText(word, { exact: true }).first().click();
  await page.waitForSelector(`${view(kind)} > *:visible`);
}

async function settingsAt(page: Page, w: Words, search: string): Promise<void> {
  await launch(page, w['view.settings'], 'settings');
  await page.locator(`${view('settings')} .ssearch input`).fill(search);
  await page.waitForTimeout(150);
}

const ACT: Record<(typeof SCENES)[number], (page: Page, w: Words) => Promise<void>> = {
  async mutes(page, w) {
    await settingsAt(page, w, w['set.mutes'].split(': ')[0] ?? '');
    const entry = page.locator(`${view('settings')} [data-entry="set.mutes"]`);
    await entry.waitFor();
    await entry.locator('.mrow').first().waitFor();
    const kinds = await entry
      .locator('.mrow [aria-pressed="true"]')
      .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.visibility));
    check(
      kinds.includes('public') && kinds.includes('private'),
      `public and private rows: ${kinds}`,
    );
    check(
      (await entry.locator('.madd [data-visibility]').count()) === 2,
      'the add form shows the choice',
    );
    await entry.scrollIntoViewIfNeeded();
  },
  async 'muted-reply'(page, w) {
    // The thread of a question with replies; mute one replier from the note's menu, then show on purpose.
    const question = page
      .locator('.list > .note')
      .filter({ hasText: 'A question for people who read Japanese' })
      .filter({ hasNotText: /同じ太さ|Same weight/ })
      .first();
    await question.getByText('A question for people', { exact: false }).first().click();
    await page.waitForSelector(`${view('thread')} .th-reply`);
    const reply = page
      .locator(`${view('thread')} .th-reply`)
      .filter({ hasText: '行間' })
      .first();
    await reply.hover();
    await reply.locator(`button[aria-label="${w['act.more']}"]`).first().click();
    await page
      .locator('.menu button, .menu [role="menuitem"]')
      .filter({ hasText: /ミュート|^Mute / })
      .first()
      .click();
    const line = page.locator(`${view('thread')} .mline`);
    await line.waitFor();
    check(
      (await line.textContent())?.includes('·') === true,
      'one muted line stands for the reply',
    );
    await line.locator('[data-f="muted-show"]').click();
    await page.locator(`${view('thread')} [data-f="muted-hide"]`).waitFor();
    check(
      (await page.locator(`${view('thread')} .hshown`).count()) === 0,
      'no per-note Shown line',
    );
  },
  async 'muted-profile'(page, w) {
    await settingsAt(page, w, w['set.mutes'].split(': ')[0] ?? '');
    const row = page
      .locator(`${view('settings')} [data-entry="set.mutes"] .mrow`)
      .filter({ has: page.locator('.av') })
      .first();
    await row.locator('.name, button').first().click();
    await page.waitForSelector(`${view('profile')} .mline`);
    check(
      (await page.locator(`${view('profile')} .hid:not(.mline)`).count()) === 0,
      'no per-note lines',
    );
    await page.locator(`${view('profile')} [data-f="muted-show"]`).click();
    await page.locator(`${view('profile')} [data-f="muted-hide"]`).waitFor();
    await page
      .locator(`${view('profile')} .list > .note:not(.hid)`)
      .first()
      .waitFor();
  },
  async 'stats-main'(page, w) {
    await launch(page, w['view.stats'], 'stats');
    await page
      .locator(`${view('stats')} .stoprow`)
      .first()
      .waitFor();
    check((await page.locator(`${view('stats')} .sfig`).count()) === 4, 'four plain figures');
  },
  async 'stats-relays'(page, w) {
    await launch(page, w['view.stats'], 'stats');
    await page.locator(`${view('stats')} [data-f="all-relays"]`).click();
    await page
      .locator(`${view('stats')} .relay-stats tbody tr`)
      .first()
      .waitFor();
  },
  async 'sync-on'(page, w) {
    await settingsAt(page, w, 'relaySync');
    const box = page.locator(`${view('settings')} [data-entry="relaySync"] input`);
    await box.waitFor();
    check((await box.isChecked()) && !(await box.isDisabled()), 'on and enabled');
  },
  async 'sync-off'(page, w) {
    await launch(page, w['view.account'], 'account');
    await page
      .locator(`${view('account')} [data-f="use"]:not([aria-current="true"])`)
      .first()
      .click();
    await page.waitForTimeout(300);
    await page.keyboard.press('Alt+Shift+N');
    await page.keyboard.press('Escape');
    await settingsAt(page, w, 'relaySync');
    const box = page.locator(`${view('settings')} [data-entry="relaySync"] input`);
    check(!(await box.isChecked()) && (await box.isDisabled()), 'off and disabled');
  },
};

const server = spawn(
  process.execPath,
  [`${here}scripts/serve.ts`, '--port=0', '--test-relay=ws://127.0.0.1:1'],
  {
    stdio: 'pipe',
  },
);
const failed: string[] = [];
let browser: Browser | undefined;
try {
  const base = await new Promise<string>((done, fail) => {
    server.stdout?.once('data', (data) => done(String(data).trim()));
    server.once('error', fail);
    server.once('exit', (code) => fail(new Error(`server exited ${code}`)));
  });
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  for (const [width, height] of SIZES)
    for (const lang of ['en', 'ja'] as const)
      for (const name of SCENES) {
        if (only && !only.includes(name)) continue;
        const ctx = await browser.newContext({
          viewport: { width, height },
          colorScheme: 'light',
          locale: lang === 'ja' ? 'ja-JP' : 'en-US',
        });
        await ctx.route('**/*', (route) =>
          route.request().url().startsWith(base)
            ? route.continue()
            : route.fulfill({ status: 204, body: '' }),
        );
        await ctx.routeWebSocket('**/*', (socket) => socket.close());
        await ctx.addInitScript(() => localStorage.setItem('lkjstr:mock', '{"live":false}'));
        const page = await ctx.newPage();
        page.setDefaultTimeout(10000);
        page.on('pageerror', (e) => failed.push(`${name}-${width}-${lang}: ${e.message}`));
        try {
          await page.goto(`${base}/`);
          await page.waitForSelector('.note');
          await ACT[name](page, lang === 'ja' ? ja : en);
          await page.waitForTimeout(350);
          await page.screenshot({ path: `${out}/${name}-${width}-${lang}.png` });
        } catch (e) {
          failed.push(`${name}-${width}-${lang}: ${String(e).split('\n')[0]}`);
          await page
            .screenshot({ path: `${out}/failed-${name}-${width}-${lang}.png` })
            .catch(() => {});
        }
        await ctx.close();
      }
  // The contact sheet: a row per size and language, a column per scene.
  const files = new Set(readdirSync(out));
  const cell = (name: string, width: number, lang: string): string => {
    const file = `${name}-${width}-${lang}.png`;
    if (!files.has(file)) return '<div class="miss">missing</div>';
    return `<img src="data:image/png;base64,${readFileSync(`${out}/${file}`).toString('base64')}" width="${width === 390 ? 195 : 360}">`;
  };
  const rows = SIZES.flatMap(([width]) =>
    (['en', 'ja'] as const).map(
      (lang) =>
        `<tr><th>${width} ${lang}</th>${SCENES.map((s) => `<td>${cell(s, width, lang)}</td>`).join('')}</tr>`,
    ),
  ).join('');
  const sheet = await browser.newPage({ viewport: { width: 3000, height: 800 } });
  await sheet.setContent(
    `<style>body{font:12px sans-serif;margin:8px}td,th{vertical-align:top;padding:4px;border:1px solid #ccc}</style><table><tr><th></th>${SCENES.map((s) => `<th>${s}</th>`).join('')}</tr>${rows}</table>`,
  );
  await sheet.screenshot({ path: `${out}/sheet.png`, fullPage: true });
} finally {
  await browser?.close();
  server.kill();
}
if (failed.length) {
  console.error(failed.join('\n'));
  process.exit(1);
}
console.log(`ok shots-settings-ui ${SCENES.length * SIZES.length * 2} captures in ${out}`);
