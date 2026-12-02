// On a phone act row the actor's name keeps its room (lead, 2026-12-03).
// node scripts/check-act-row-names.mjs [--out=DIR] [--shots] [--dist=DIR]   (build first: node scripts/build.ts)
// At 390 and 1440 px, light and dark, English and Japanese, on the mock engine: every act row is one line with its
// controls inside, nothing overflows sideways, each name shows whole or at least 5em of rendered width, "+N" and the
// target mark appear only when the row is short (and the full sentence is their accessible name), never both forms.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const here = new URL('..', import.meta.url).pathname;
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const out = arg('out') ?? `${here}../tmp/act-row-names`;
const shots = process.argv.includes('--shots');
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
mkdirSync(out, { recursive: true });
const NAMES = {
  whole: null,
  short: 'Sam',
  cjk: '佐藤健二',
  long: 'Bartholomew Maximilian Featherstonehaugh-Wells Bartholomew Maximilian Featherstonehaugh-Wells',
  cjkLong: '佐藤健二佐藤健二佐藤健二佐藤健二佐藤健二佐藤健二佐藤健二',
};
// The row's own width where each short form starts (act-short.css).
const MARK_AT = 460;
const TARGET_AT = 520;
const failures = [];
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
const open = async (w, h, theme, lang, tab) => {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    colorScheme: theme,
    hasTouch: w < 600,
  });
  await ctx.route('**/*', (r) =>
    r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
  );
  await ctx.routeWebSocket('**/*', (x) => x.close());
  await ctx.addInitScript(
    ([l, layout, language]) => {
      localStorage.setItem('lkjstr:mock', '{"live":false}');
      localStorage.setItem('lkjstr:settings', JSON.stringify({ language }));
      localStorage.setItem('lkjstr:layout:main', layout);
    },
    ['', JSON.stringify({ type: 'pane', id: 'shots', tabs: [tab], active: tab }), lang],
  );
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  await page.goto(base);
  return { ctx, page };
};
/** Everything one act row must satisfy, measured in the page. */
const measure = ([rowSel, lineSel, nameSel, rowsSel, marksAt, targetAt]) =>
  [...document.querySelectorAll(rowsSel)].slice(0, 8).map((row) => {
    const box = row.querySelector(rowSel).getBoundingClientRect();
    const line = row.querySelector(lineSel);
    const lh = parseFloat(getComputedStyle(line).lineHeight) || 20;
    const lineBox = line.getBoundingClientRect();
    const btns = [...row.querySelectorAll(`${rowSel} .actx-btn`)].map((b) =>
      b.getBoundingClientRect(),
    );
    const time = row.querySelector(`${rowSel} time`)?.getBoundingClientRect();
    const name = row.querySelector(nameSel);
    const fs = parseFloat(getComputedStyle(name).fontSize);
    const shown = (e) => getComputedStyle(e).display !== 'none';
    const sentence = (el) => (el.getAttribute('title') ?? '').trim();
    const more = [...row.querySelectorAll('.ashort-more')].map((m) => {
      const words = m.querySelector('.ashort-words');
      const mark = m.querySelector('.ashort-mark');
      return {
        words: shown(words),
        mark: shown(mark),
        full:
          mark.getAttribute('aria-label') === words.textContent.trim() &&
          !!words.textContent.trim(),
      };
    });
    const target = [...row.querySelectorAll('.ashort-target')].map((m) => {
      const words = m.querySelector('.ashort-words');
      const glyph = m.querySelector('.ashort-glyph');
      return {
        words: shown(words),
        glyph: shown(m) && shown(glyph),
        shown: shown(m),
        full:
          glyph.getAttribute('aria-label') === words.textContent.replace(/^[\s·]+/, '').trim() &&
          !!glyph.getAttribute('aria-label'),
      };
    });
    const lineTitle = sentence(line);
    return {
      width: Math.round(box.width),
      oneLine: lineBox.height <= lh * 1.4 && box.height <= lh * 1.4 + 6,
      controlsInside:
        btns.length === 4 &&
        btns.every(
          (b) =>
            b.top >= box.top - 1 &&
            b.bottom <= box.bottom + 1 &&
            b.right <= innerWidth &&
            b.left >= 0,
        ),
      timeInside: !time || (time.right <= innerWidth && btns.every((b) => b.left >= time.left)),
      // Whole, or at least 5em of rendered width.
      nameOk: name.clientWidth + 0.5 >= Math.min(name.scrollWidth, 5 * fs),
      nameW: Math.round(name.clientWidth),
      nameWhole: name.scrollWidth <= name.clientWidth + 1,
      wide: box.width,
      more,
      target,
      lineTitle,
      moreOk: more.every(
        (m) => m.full && (box.width <= marksAt ? m.mark && !m.words : !m.mark && m.words),
      ),
      targetOk: target.every((m) => {
        if (!m.full) return false;
        if (box.width > targetAt) return m.words && !m.glyph;
        return !m.words && (m.glyph || box.width <= 250);
      }),
    };
  });
const over = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const rows = [
  [
    'notifications',
    '.nfaces',
    '.nfaces > .nwho',
    '.nwho .name',
    '.notif[data-type="reaction"], .notif[data-type="repost"]',
  ],
  [
    'activity',
    '.actwho',
    '.actwho .actline',
    '.actline .name',
    '.actrow[data-type="reaction"], .actrow[data-type="repost"]',
  ],
];
for (const [w, h] of (process.env.SIZES ?? '390x844,1440x900')
  .split(',')
  .map((x) => x.split('x').map(Number)))
  for (const theme of ['light', 'dark'])
    for (const lang of ['en', 'ja'])
      for (const [tab, rowSel, lineSel, nameSel, rowsSel] of rows) {
        const t = `${tab}-${w}-${theme}-${lang}`;
        let c;
        try {
          c = await open(w, h, theme, lang, tab);
          const { page } = c;
          await page.waitForSelector(`${rowsSel.split(',')[0]} .actx-btn`);
          for (const [kind, text] of Object.entries(NAMES)) {
            if (text)
              await page.evaluate(
                ([sel, name]) => {
                  for (const e of document.querySelectorAll(sel)) e.textContent = name;
                },
                [nameSel, text],
              );
            const list = await page.evaluate(measure, [
              rowSel,
              lineSel,
              nameSel,
              rowsSel,
              MARK_AT,
              TARGET_AT,
            ]);
            if (!list.length) failures.push(`${t}/${kind}: no rows`);
            for (const r of list) {
              const bad = [];
              if (!r.oneLine) bad.push('not one line');
              if (!r.controlsInside) bad.push('controls outside');
              if (!r.timeInside) bad.push('time outside');
              if (!r.nameOk) bad.push(`name ${r.nameW}px under 5em`);
              if (!r.moreOk) bad.push(`+N form ${JSON.stringify(r.more)}`);
              if (!r.targetOk) bad.push(`target form ${JSON.stringify(r.target)}`);
              if (!r.lineTitle) bad.push('no sentence in title');
              if (bad.length) failures.push(`${t}/${kind} (row ${r.width}px): ${bad.join(', ')}`);
            }
            if ((await over(page)) > 0) failures.push(`${t}/${kind}: page overflows`);
            if (kind === 'whole') {
              const forms = list.map(
                (r) =>
                  `${r.width}px ${r.more.map((m) => (m.mark ? '+N' : 'words')).join('')}${r.target.map((m) => (m.glyph ? '/glyph' : m.words ? '/words' : '/none')).join('')} name${r.nameW}${r.nameWhole ? '(whole)' : ''}`,
              );
              console.log(t, forms.slice(0, 4).join(' | '));
              if (shots) await page.screenshot({ path: `${out}/${t}.png` });
            }
          }
        } catch (e) {
          failures.push(`${t}: ${String(e).split('\n')[0]}`);
        }
        await c?.ctx.close();
      }
await browser.close();
server.kill();
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('ok act-row-names');
