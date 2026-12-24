// Posts that quote posts that quote posts (owner Post 370888; fixtures-stress.ts), with names and words that have no
// end: every card stays inside the one around it, a post drawn as a card is not also a link in the words above it, and
// a quote whose text is all shown neither fades nor keeps blank lines. 280 to 1440 px, light and dark.
// node scripts/check-nested-quotes.mjs [--out=DIR] [--shots]   (build first: node scripts/build.ts; LAVA89_CHROME names Chrome)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { idOf } from '../src/engine/mock/world.ts';

const here = new URL('..', import.meta.url).pathname;
const out =
  process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? `${here}../tmp/nested-quotes`;
const shots = process.argv.includes('--shots');
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
mkdirSync(out, { recursive: true });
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

/** Runs in the page, on the opened note. */
function faults(el) {
  const bad = [];
  // Cut on purpose (a long name's ellipsis): a box between it and its card hides what is past it.
  const cut = (e, card) => {
    for (let a = e.parentElement; a && a !== card; a = a.parentElement)
      if (getComputedStyle(a).overflowX !== 'visible') return true;
    return false;
  };
  for (const card of el.querySelectorAll('.quote, .minicard')) {
    const box = card.getBoundingClientRect();
    for (const e of card.querySelectorAll('*')) {
      const r = e.getBoundingClientRect();
      const past = Math.round(Math.max(r.right - box.right, box.left - r.left));
      if (r.width && past > 1 && !cut(e, card))
        bad.push(`${e.className || e.tagName} is ${past}px past its card`);
    }
    // The card's own words, and whether another card is drawn in it.
    const words = card.querySelector('.qtext, .minitext');
    const under = [...card.querySelectorAll('.minicard')].some((c) => c !== card);
    if (under && words?.querySelector('.refword')) bad.push(`said twice: ${words.textContent}`);
  }
  for (const words of el.querySelectorAll('.qtext > div')) {
    const lines =
      words.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(words).lineHeight);
    if (/\n\s*$/.test(words.textContent ?? ''))
      bad.push(`blank lines end a quote of ${lines} lines`);
  }
  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth) bad.push('the page scrolls sideways');
  return [...new Set(bad)];
}

const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
const cases = [280, 390, 1440].flatMap((w) =>
  ['light', 'dark'].flatMap((theme) => [7310, 7311, 7315].map((n) => ({ w, theme, n }))),
);
async function look({ w, theme, n }) {
  const tag = `${n}-${w}-${theme}`;
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: theme });
  try {
    await ctx.route('**/*', (r) =>
      r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
    );
    await ctx.routeWebSocket('**/*', (x) => x.close());
    await ctx.addInitScript(() =>
      localStorage.setItem('lkjstr:mock', '{"live":false,"stress":true}'),
    );
    const page = await ctx.newPage();
    page.setDefaultTimeout(9000);
    await page.goto(`${base}/n/note1${idOf(n).slice(0, 58)}`);
    const note = page.locator(
      `.view[data-kind="thread"]:visible article.note[data-note="${idOf(n)}"]`,
    );
    await note.locator('.quote .qtext').first().waitFor();
    if (shots) await page.screenshot({ path: `${out}/nested-${tag}.png` });
    for (const fault of await note.evaluate(faults)) failures.push(`${tag}: ${fault}`);
  } catch (e) {
    failures.push(`${tag}: ${String(e).split('\n')[0]}`);
  } finally {
    await ctx.close();
  }
}
try {
  const next = async () => {
    for (let c = cases.shift(); c; c = cases.shift()) await look(c);
  };
  await Promise.all([next(), next(), next()]);
} finally {
  await browser.close();
  server.kill();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('ok nested quotes');
process.exit(0);
