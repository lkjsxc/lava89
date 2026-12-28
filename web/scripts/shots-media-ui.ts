// Own-note media deletion and switching in the media tab, on the mock build: node scripts/shots-media-ui.ts <out dir>.
// Loopback only; the fixture hosts' pictures are drawn here. A fresh context per size, theme and language walks the
// "…" entry, the picker, the confirmation, an answer, and the media tab on file 2 of 5 (then keys and arrows), checks
// each step, and writes the captures and sheet.png.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { browserTmp } from './browser-tmp.ts';

const here = new URL('..', import.meta.url).pathname;
process.env.TMPDIR = browserTmp(process.env.TMPDIR ?? `${here}../tmp/temp`);
mkdirSync(process.env.TMPDIR, { recursive: true });
const out = process.argv[2] ?? `${here}../tmp/media-ui`;
mkdirSync(out, { recursive: true });
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const must = (ok: boolean, what: string): void => {
  if (!ok) throw new Error(`media-ui: ${what}`);
};
/** A picture per fixture address, its colours from the address. */
const art = (url: string): string => {
  let hue = 0;
  for (const c of url) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1067"><defs><linearGradient id="g" x2="0" y2="1"><stop offset="0" stop-color="hsl(${hue},60%,78%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360},45%,42%)"/></linearGradient></defs><rect width="1600" height="1067" fill="url(#g)"/><circle cx="1150" cy="300" r="120" fill="#fff" opacity=".85"/><path d="M0 700L420 430L800 660L1240 380L1600 640V1067H0z" fill="hsl(${(hue + 60) % 360},35%,32%)"/></svg>`;
};
const server = spawn(
  process.execPath,
  [`${here}scripts/serve.ts`, '--port=0', '--test-relay=ws://127.0.0.1:1'],
  { stdio: 'pipe' },
);
const names: string[] = [];
try {
  const base = await new Promise<string>((done, fail) => {
    server.stdout?.once('data', (d) => done(String(d).trim()));
    server.once('exit', (c) => fail(new Error(`server exited ${c}`)));
  });
  const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const)
    for (const theme of ['light', 'dark'] as const)
      for (const lang of ['en', 'ja'] as const) {
        const phone = width < 500;
        const ctx = await browser.newContext({
          viewport: { width, height },
          locale: lang === 'ja' ? 'ja-JP' : 'en-US',
          colorScheme: theme,
          hasTouch: phone,
          isMobile: phone,
        });
        await ctx.route('**/*', (r) => {
          const url = r.request().url();
          if (url.startsWith(base)) return r.continue();
          if (r.request().resourceType() === 'image' && /blossom\.band|nostr\.build/.test(url))
            return r.fulfill({ status: 200, contentType: 'image/svg+xml', body: art(url) });
          return r.fulfill({ status: 404, body: '' });
        });
        await ctx.routeWebSocket('**/*', (s) => s.close());
        await ctx.addInitScript(() => localStorage.setItem('lkjstr:mock', '{"live":false}'));
        const page = await ctx.newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        const tag = `${width}-${theme}-${lang}`;
        const snap = async (name: string): Promise<void> => {
          await page.waitForTimeout(250);
          const file = `${name}-${tag}`;
          await page.screenshot({ path: `${out}/${file}.png` });
          names.push(file);
        };
        await page.goto(base);
        await page.waitForSelector('.note');
        const own = await findOwn(page);
        // Another person's note has no entry.
        const other = page
          .locator('.view:visible .note:not(:has-text("Media deletion fixture"))')
          .first();
        await other.locator('button.a-more').click();
        const menu = page.locator('.menu');
        await menu.waitFor();
        must(!(await menu.locator('.danger').count()), `${tag}: entry on another note`);
        await page.keyboard.press('Escape');
        await own.locator('button.a-more').click();
        const entry = menu.locator('button', {
          hasText: lang === 'ja' ? 'ファイルをサーバーから削除' : 'Delete a file from its server',
        });
        await entry.waitFor();
        await snap('1-menu');
        await entry.click();
        const sheet = page.locator('.mdel-sheet');
        await sheet.locator('.mdel-cell img').first().waitFor();
        must((await sheet.locator('.mdel-cell').count()) === 5, `${tag}: five files`);
        must((await sheet.locator('.mdel-cell:disabled').count()) === 1, `${tag}: one off`);
        await page.waitForFunction(() =>
          [...document.querySelectorAll<HTMLImageElement>('.mdel-cell img')].every(
            (i) => i.complete,
          ),
        );
        await snap('2-picker');
        // English deletes the first file (204); Japanese the fifth, which the host refuses (403).
        await sheet
          .locator('.mdel-cell')
          .nth(lang === 'en' ? 0 : 4)
          .click();
        await sheet.locator('.mdel-facts').waitFor();
        await snap('3-confirm');
        await sheet.locator('.btn.danger').click();
        await sheet.locator('.btn.primary').waitFor();
        const title = await sheet.locator('h2').textContent();
        must(
          lang === 'en'
            ? title === 'Deleted from blossom.band'
            : title === 'blossom.bandに拒否されました',
          `${tag}: answer ${title}`,
        );
        await snap('4-result');
        await sheet.locator('.btn.primary').click();
        // The media tab on file 2 of 5, then a key and an arrow move it in place.
        await own.locator('a.mbox').nth(1).click();
        const view = page.locator('.view.mview:visible');
        await view.locator('.mstage > img').waitFor();
        await page.waitForFunction(() => {
          const img = document.querySelector<HTMLImageElement>('.view.mview .mstage > img');
          return !!img?.complete && img.naturalWidth > 0 && img.style.visibility !== 'hidden';
        });
        must((await view.locator('.mpos').textContent()) === '2 / 5', `${tag}: 2 / 5`);
        await snap('5-viewer');
        await page.keyboard.press('ArrowRight');
        must((await view.locator('.mpos').textContent()) === '3 / 5', `${tag}: key`);
        await view.locator('.mnav.prev').click();
        await view.locator('.mnav.prev').click();
        must((await view.locator('.mpos').textContent()) === '1 / 5', `${tag}: arrow`);
        must(!(await view.locator('.mnav.prev').isVisible()), `${tag}: no arrow before the first`);
        must(!errors.length, `${tag}: ${errors.join('; ')}`);
        await ctx.close();
      }
  await browser.close();
  const cards = names
    .map(
      (n) =>
        `<figure><figcaption>${n}</figcaption><img src="data:image/png;base64,${readFileSync(`${out}/${n}.png`).toString('base64')}"></figure>`,
    )
    .join('');
  writeFileSync(
    `${out}/sheet.html`,
    `<!doctype html><meta charset="utf-8"><style>body{margin:12px;background:#ddd;font:13px sans-serif}main{display:grid;grid-template-columns:repeat(5,1fr);gap:10px;align-items:start}figure{margin:0}img{width:100%;display:block;border:1px solid #999}</style><main>${cards}</main>`,
  );
  const b2 = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  const p2 = await b2.newPage({ viewport: { width: 2400, height: 900 } });
  await p2.goto(`file://${out}/sheet.html`);
  await p2.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await p2.screenshot({ path: `${out}/sheet.png`, fullPage: true });
  await b2.close();
  console.log(`ok media-ui ${names.length} shots`);
} finally {
  server.kill();
}

/** The mock's own note with five files, scrolled into view in the reading tile. */
async function findOwn(page: Page) {
  const note = page.locator('.view:visible .note:has-text("Media deletion fixture")').first();
  for (let i = 0; i < 40 && !(await note.count()); i++) {
    await page.mouse.move(200, 400);
    await page.mouse.wheel(0, 1200);
    await page.waitForTimeout(120);
  }
  await note.scrollIntoViewIfNeeded();
  await note.locator('a.mbox img').first().waitFor();
  return note;
}
