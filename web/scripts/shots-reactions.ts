// Reaction disclosure, Activity and full notification sources at 390x844 and 1440x900, English and Japanese.
// node scripts/shots-reactions.ts [--out=DIR]   (build first: node scripts/build.ts)
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { type Browser, chromium, type Page } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';

const here = new URL('..', import.meta.url).pathname;
process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? `${here}../tmp/temp`);
mkdirSync(process.env.TMPDIR, { recursive: true });
const out =
  process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? `${here}../tmp/reactions-shots`;
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
mkdirSync(out, { recursive: true });
const server = spawn(
  process.execPath,
  [`${here}scripts/serve.ts`, '--port=0', '--test-relay=ws://127.0.0.1:1'],
  { stdio: 'pipe' },
);
const failed: string[] = [];
let browser: Browser | undefined;
const layout = (tab: string): string =>
  JSON.stringify({ type: 'pane', id: 'shots', tabs: [tab], active: tab });
try {
  const base = await new Promise<string>((done, fail) => {
    server.stdout?.once('data', (data) => done(String(data).trim()));
    server.once('error', fail);
    server.once('exit', (code) => fail(new Error(`server exited ${code}`)));
  });
  browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ] as const)
    for (const lang of ['en', 'ja'] as const) {
      const tag = `${width}-${lang}`;
      const scene = async (
        name: string,
        tab: string,
        act: (page: Page, shot: (suffix?: string) => Promise<void>) => Promise<void>,
      ) => {
        const ctx = await browser!.newContext({
          viewport: { width, height },
          locale: lang === 'ja' ? 'ja-JP' : 'en-US',
          colorScheme: 'light',
        });
        await ctx.route('**/*', (r) =>
          r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
        );
        await ctx.routeWebSocket('**/*', (s) => s.close());
        await ctx.addInitScript(
          ([m, l]) => {
            localStorage.setItem('lkjstr:mock', m!);
            localStorage.setItem('lkjstr:layout:main', l!);
          },
          ['{"live":false}', layout(tab)],
        );
        const page = await ctx.newPage();
        page.setDefaultTimeout(10000);
        page.on('pageerror', (e) => failed.push(`${name}-${tag}: ${e.message}`));
        const shot = async (suffix = ''): Promise<void> => {
          await page.waitForTimeout(350);
          await page.screenshot({ path: `${out}/${name}${suffix}-${tag}.png` });
        };
        try {
          await page.goto(base);
          await page.waitForSelector(tab === 'global' ? '.note' : `.view[data-kind="${tab}"]`);
          await act(page, shot);
        } catch (e) {
          failed.push(`${name}-${tag}: ${String(e).split('\n')[0]}`);
        }
        await ctx.close();
      };
      /** Scrolls the front view by a page at a time and keeps each page. */
      const pages = (n: number) => async (page: Page, shot: (s?: string) => Promise<void>) => {
        const view = page.locator('.view:visible').last();
        for (let i = 0; i < n; i++) {
          await view.evaluate((el, k) => el.scrollTo(0, k * (el.clientHeight - 60)), i);
          await shot(`-${i + 1}`);
        }
      };
      const target = (page: Page) =>
        page.locator('.note[data-note]:has(.rtoggle):has(.rchip img)').first();
      await scene('note-closed', 'global', async (page, shot) => {
        const note = target(page);
        await note.scrollIntoViewIfNeeded();
        assert.equal(await note.locator('.rtoggle').getAttribute('aria-expanded'), 'false');
        assert.equal(await note.locator('.rpanel:visible').count(), 0);
        await shot();
      });
      await scene('note-open', 'global', async (page, shot) => {
        const note = target(page);
        await note.locator('.rtoggle').click();
        await note.locator('.rpanel .ractor').first().waitFor();
        assert.ok((await note.locator('.rgroup').count()) >= 2);
        assert.ok((await note.locator('.rgmark img').count()) >= 1);
        await note.scrollIntoViewIfNeeded();
        await shot();
      });
      await scene('activity', 'activity', async (page, shot) => {
        await page.waitForSelector('.actrow');
        const types = await page
          .locator('.actrow')
          .evaluateAll((e) => e.map((r) => (r as HTMLElement).dataset.type));
        for (const t of ['reaction', 'repost', 'zap', 'reply', 'quote'])
          assert.ok(types.includes(t), `activity type ${t} (${types.join(',')})`);
        assert.ok((await page.locator('.actrow .minimissing').count()) >= 1);
        await pages(3)(page, shot);
      });
      await scene('notifications', 'notifications', async (page, shot) => {
        await page.waitForSelector('.nsrc .note');
        assert.ok((await page.locator('.nevent .nref .minicard').count()) >= 1);
        await pages(4)(page, shot);
      });
    }
} finally {
  await browser?.close();
  server.kill();
}
if (failed.length) {
  console.error(failed.join('\n'));
  process.exit(1);
}
spawnSync('sh', ['-c', `ls ${out} | wc -l`], { stdio: 'inherit' });
console.log('ok shots-reactions');
