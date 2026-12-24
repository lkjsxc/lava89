// The small lines over a note line up (docs/design.md, A note). On a phone and in a wide tile: the repost mark does not
// touch the name, "+1 reposted" follows the name without a gap, the mark after a name in Notifications is level with
// it, and a line of words alone starts where the name under it does.
// node scripts/check-context-lines.mjs [--out=DIR]   (build first: node scripts/build.ts; LAVA89_CHROME names Chrome)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const here = new URL('..', import.meta.url).pathname;
const out = process.argv.find((a) => a.startsWith('--out='))?.slice(6);
if (out) mkdirSync(out, { recursive: true });
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
const failures = [];
const server = spawn(
  process.execPath,
  [`${here}scripts/serve.ts`, '--port=0', '--test-relay=ws://127.0.0.1:1'],
  { stdio: 'pipe' },
);
const base = await new Promise((done, fail) => {
  server.stdout?.once('data', (d) => done(String(d).trim()));
  server.once('error', fail);
});

/** Runs in the page: what each kind of line measures, in px. */
function measure() {
  const words = (e) => {
    const r = document.createRange();
    r.selectNodeContents(e);
    return r.getBoundingClientRect();
  };
  const seen = (e) => e?.checkVisibility() && e.getBoundingClientRect().width > 0;
  const all = (q) => [...document.querySelectorAll(q)].filter(seen);
  return {
    reposts: all('.view .ctx.rline').map((line) => {
      const name = line.querySelector('.rwho > .name');
      const mark = line.querySelector(':scope > .i').getBoundingClientRect();
      const did = [...line.querySelectorAll('.ashort-mark, .ashort-words, .rdid')].find(seen);
      return {
        name: name.textContent,
        before: words(name).left - mark.right,
        after: did.getBoundingClientRect().left - name.getBoundingClientRect().right,
        lines: Math.round(line.getBoundingClientRect().height),
      };
    }),
    // An act row this short keeps its width for the name.
    short: all('.view .nfaces')
      .filter((row) => row.clientWidth <= 250)
      .map((row) => [...row.querySelectorAll('.ashort-target')].some(seen)),
    marks: all('.view .nwho .ashort-glyph').map((glyph) => {
      const a = glyph.getBoundingClientRect();
      const b = glyph.closest('.nwho').querySelector('.name').getBoundingClientRect();
      return { off: a.top + a.height / 2 - (b.top + b.height / 2) };
    }),
    labels: all('.view .note > .ctx:not(.act-context)')
      .filter((line) => !line.querySelector(':scope > .i'))
      .map((line) => ({
        said: line.textContent,
        off:
          words(line).left -
          line.parentElement.querySelector('.nhead > .name').getBoundingClientRect().left,
      })),
  };
}

const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
async function look(width, lang, path, tab) {
  const tag = `${tab ?? 'profile'}-${width}-${lang}`;
  const ctx = await browser.newContext({
    viewport: { width, height: 900 },
    locale: lang === 'ja' ? 'ja-JP' : 'en-US',
  });
  try {
    await ctx.route('**/*', (r) =>
      r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
    );
    await ctx.routeWebSocket('**/*', (x) => x.close());
    await ctx.addInitScript((active) => {
      localStorage.setItem('lkjstr:mock', '{"live":false}');
      const tabs = ['home', 'notifications'];
      if (active && !localStorage.getItem('lkjstr:layout:main'))
        localStorage.setItem(
          'lkjstr:layout:main',
          JSON.stringify({ type: 'pane', id: 'a', tabs, active }),
        );
    }, tab);
    const page = await ctx.newPage();
    page.setDefaultTimeout(9000);
    await page.goto(`${base}${path}`);
    // Every kind of post a person made, those with only a label among them.
    if (!tab)
      await page
        .locator('.pkinds [role="tab"]')
        .filter({ hasText: /^All$|^すべて$/ })
        .first()
        .click();
    await page.locator('.view:visible .note .nhead > .name').first().waitFor();
    await page.waitForTimeout(500);
    const got = await page.evaluate(measure);
    if (out) await page.screenshot({ path: `${out}/lines-${tag}.png` });
    for (const r of got.reposts) {
      if (r.before < 2.5) failures.push(`${tag}: the repost mark touches ${r.name} (${r.before})`);
      if (r.after > 14) failures.push(`${tag}: a gap of ${r.after}px after ${r.name}`);
      if (r.lines > 30) failures.push(`${tag}: the repost line of ${r.name} wraps`);
    }
    if (got.short.some(Boolean)) failures.push(`${tag}: a mark takes a short row's room`);
    for (const m of got.marks)
      if (Math.abs(m.off) > 1.5) failures.push(`${tag}: a mark ${m.off}px off its name's middle`);
    for (const l of got.labels)
      if (Math.abs(l.off) > 1) failures.push(`${tag}: "${l.said}" starts ${l.off}px off the name`);
    return got;
  } catch (e) {
    failures.push(`${tag}: ${String(e).split('\n')[0]}`);
  } finally {
    await ctx.close();
  }
}
try {
  const cases = [390, 1440].flatMap((w) =>
    ['en', 'ja'].flatMap((l) => [
      [w, l, '/', 'home'],
      [w, l, '/', 'notifications'],
      [w, l, '/p/komorebi'],
    ]),
  );
  cases.push([280, 'en', '/', 'notifications']);
  const seen = { reposts: 0, marks: 0, labels: 0, short: 0 };
  const next = async () => {
    for (let c = cases.shift(); c; c = cases.shift()) {
      const got = await look(...c);
      for (const k of Object.keys(seen)) seen[k] += got?.[k].length ?? 0;
    }
  };
  await Promise.all([next(), next(), next()]);
  for (const [k, n] of Object.entries(seen)) if (!n) failures.push(`no ${k} were on screen`);
} finally {
  await browser.close();
  server.kill();
}
if (failures.length) {
  console.error([...new Set(failures)].join('\n'));
  process.exit(1);
}
console.log('ok context lines');
process.exit(0);
