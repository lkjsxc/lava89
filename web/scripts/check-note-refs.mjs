// Quotes where they were written (owner, 2026-12-03 05:12 JST) and no "Note · Name" labels (04:59): a note with two
// placed quotes (one alone on its line, one inside a sentence), a deleted one and one named only by a q tag
// (fixtures-note-refs.ts), opened as its thread at 390 and 1440 px, light and dark.
// node scripts/check-note-refs.mjs [--out=DIR] [--shots]   (build first: node scripts/build.ts; LAVA89_CHROME names Chrome)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { idOf } from '../src/engine/mock/world.ts';

const here = new URL('..', import.meta.url).pathname;
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const out = arg('out') ?? `${here}../tmp/note-refs`;
const shots = process.argv.includes('--shots');
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
mkdirSync(out, { recursive: true });
const ID = idOf(9720);
const NOTE = `.view[data-kind="thread"]:visible article.note[data-note="${ID}"]`;
/** What the body shows, in order: words by their first characters, cards by whose post they hold. */
const EXPECT = [
  'text:Two posts changed',
  'card:Relay retention',
  'text:This one I read twice',
  'card:Last light',
  'text:It still holds up.',
  'gone',
  'text:That is the list.',
  'card:霜の朝',
];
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
const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
try {
  for (const [w, h] of (process.env.SIZES ?? '390x844,1440x900')
    .split(',')
    .map((x) => x.split('x').map(Number)))
    for (const theme of ['light', 'dark']) {
      const tag = `${w}-${theme}`;
      const ctx = await browser.newContext({
        viewport: { width: w, height: h },
        colorScheme: theme,
        hasTouch: w < 600,
      });
      try {
        await ctx.route('**/*', (r) =>
          r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
        );
        await ctx.routeWebSocket('**/*', (x) => x.close());
        await ctx.addInitScript(() => localStorage.setItem('lkjstr:mock', '{"live":false}'));
        const page = await ctx.newPage();
        page.setDefaultTimeout(9000);
        await page.goto(`${base}/n/note1${ID.slice(0, 58)}`);
        const note = page.locator(NOTE);
        await note.locator('.content .qtext').first().waitFor();
        for (const slot of await note.locator('.content [data-ref-slot]').all()) {
          await slot.scrollIntoViewIfNeeded();
          await slot.locator('.quote:not(.qloading), .refgone').waitFor();
        }
        const facts = await note.evaluate((el) => {
          const body = el.querySelector('.content');
          const kids = [...(body?.children ?? [])].filter(
            (c) => c.getBoundingClientRect().height > 0,
          );
          const read = (slot) => {
            const c = slot.matches('.quote-slot') ? slot.firstElementChild : slot;
            return c.classList.contains('text')
              ? `text:${c.textContent ?? ''}`
              : c.matches('.quote.muted, .refgone')
                ? 'gone'
                : `card:${c.querySelector('.qtext')?.textContent ?? ''}`;
          };
          const tops = kids.map((c) => Math.round(c.getBoundingClientRect().top));
          const root = document.documentElement;
          return {
            order: kids.map(read),
            ordered: tops.every((t, i) => i === 0 || t >= (tops[i - 1] ?? 0)),
            edges: [...el.querySelectorAll('.content > .text')].map((t) => t.textContent ?? ''),
            links: [...el.querySelectorAll('.content > .text .refword')].map((l) => l.textContent),
            labels:
              el.closest('.view')?.textContent?.match(/(?:投稿|Note|Post|記事|Article) · /g) ?? [],
            overflow: root.scrollWidth - root.clientWidth,
          };
        });
        const got = facts.order.map((o, i) =>
          o.startsWith(EXPECT[i] ?? '\u0000') ? (EXPECT[i] ?? o) : o.slice(0, 40),
        );
        if (JSON.stringify(got) !== JSON.stringify(EXPECT))
          failures.push(`${tag}: order ${JSON.stringify(got)}`);
        if (!facts.ordered) failures.push(`${tag}: pieces are not top to bottom`);
        if (facts.edges.some((t) => /^\s*\n|\n\s*$/.test(t)))
          failures.push(
            `${tag}: words keep a blank line beside a card ${JSON.stringify(facts.edges)}`,
          );
        // The one link left is the address written without nostr:, whole; the others are cards.
        if (facts.links.length !== 1 || !/^nevent1\w{80,}$/.test(facts.links[0]))
          failures.push(`${tag}: links in the words ${JSON.stringify(facts.links)}`);
        if (facts.labels.length) failures.push(`${tag}: generic labels ${facts.labels}`);
        if (facts.overflow > 0) failures.push(`${tag}: horizontal overflow ${facts.overflow}`);
        if (shots) await page.screenshot({ path: `${out}/note-refs-${tag}.png`, fullPage: false });
        // A card in the middle opens its own post.
        await note.locator('.content .quote').filter({ hasText: 'Relay retention' }).click();
        // The quoted post is a fixture card only, so a tab opened for exactly its id is the proof.
        const went = await page
          .waitForFunction(
            (x) =>
              Object.keys(localStorage).some((k) => (localStorage.getItem(k) ?? '').includes(x)),
            idOf(9721),
            { timeout: 9000 },
          )
          .then(() => true)
          .catch(() => false);
        if (!went)
          failures.push(
            `${tag}: the first card did not open its post; tabs ${await page.evaluate(() =>
              JSON.stringify([...document.querySelectorAll('.tab')].map((t) => t.textContent)),
            )}`,
          );
      } catch (e) {
        failures.push(`${tag}: ${String(e).split('\n')[0]}`);
      } finally {
        await ctx.close();
      }
    }
} finally {
  await browser.close();
  server.kill();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('ok note refs');
process.exit(0);
