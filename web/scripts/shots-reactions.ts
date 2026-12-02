// Reaction disclosure, Activity, notification targets and reply parents at 390x844 and 1440x900, English and
// Japanese, light and dark.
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
// Direct-reply fixtures (src/engine/mock/fixtures-direct-replies.ts): a root, its reply, a reply with a missing parent.
const ROOT = '00002648f9ded4df127a31f0894acaf394d830e4b5e440c7a7a1a60965978120';
const DIRECT = '000026496476a920722bb278a3c2bc2ac9ba08a6c60931ee0e264697d4f3760e';
const MISSING = '0000265211878b79944d2430101c2a2d1167208eac25218f4677972ff343f735';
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
    for (const lang of ['en', 'ja'] as const)
      for (const theme of ['light', 'dark'] as const) {
        const tag = `${width}-${lang}-${theme}`;
        const scene = async (
          name: string,
          tab: string,
          act: (page: Page, shot: (suffix?: string) => Promise<void>) => Promise<void>,
        ) => {
          const ctx = await browser!.newContext({
            viewport: { width, height },
            locale: lang === 'ja' ? 'ja-JP' : 'en-US',
            colorScheme: theme,
          });
          await ctx.route('**/*', (r) =>
            r.request().url().startsWith(base)
              ? r.continue()
              : r.fulfill({ status: 204, body: '' }),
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
        /** Scrolls the front view until `sel` is drawn, then centres it. */
        const reach = async (page: Page, sel: string) => {
          const view = page.locator('.view:visible').last();
          for (let i = 0; i < 40 && !(await page.locator(sel).count()); i++)
            await view.evaluate((el) => el.scrollBy(0, el.clientHeight - 60));
          const el = page.locator(sel).first();
          await el.evaluate((e) => e.scrollIntoView({ block: 'center' }));
          return el;
        };
        const target = (page: Page) =>
          page.locator('.note[data-note]:has(.reactors-toggle):has(.rchip img)').first();
        await scene('reply-parent', 'global', async (page, shot) => {
          const note = await reach(page, `.note[data-note="${DIRECT}"]`);
          assert.equal(await note.locator(':scope > .rparent').getAttribute('data-parent'), ROOT);
          await shot();
        });
        await scene('reply-missing', 'global', async (page, shot) => {
          const note = await reach(page, `.note[data-note="${MISSING}"]`);
          assert.equal(
            await note.locator(':scope > .rpline').getAttribute('data-state'),
            'missing',
          );
          await shot();
        });
        await scene('disclosure', 'global', async (page, shot) => {
          const note = target(page);
          await note.locator('.reactors-toggle').click();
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
          await shot();
        });
        for (const type of ['reaction', 'repost', 'zap'])
          await scene(`notif-${type}`, 'notifications', async (page, shot) => {
            const row = await reach(page, `.notif[data-type="${type}"]:has(.nsrc > .note)`);
            assert.equal(await row.locator('.minicard').count(), 0);
            await row.evaluate((e) => e.scrollIntoView({ block: 'start' }));
            await shot();
          });
        await scene('notif-reply', 'notifications', async (page, shot) => {
          const note = await reach(page, `.note[data-note="${DIRECT}"]`);
          assert.equal(await note.locator(':scope > .rparent').count(), 1);
          await shot();
        });
        await scene('notif-quote', 'notifications', async (page, shot) => {
          await reach(page, '.view:visible article.note:has(.quote)');
          await shot();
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
