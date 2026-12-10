// Post and act rows (owner, 2026-12-03): act rows start at the row's edge with ⋯ last after Like, emoji and Repost; ⋯
// opens the act itself; the Like button sends the account's chosen quick reaction; a nested event's cut marker is one
// quiet line that opens the rest; a reply notification shares the timeline parent layout.
// node scripts/check-post-row-ui.mjs [--out=DIR] [--shots]   (build first: node scripts/build.ts; LAVA89_CHROME names Chrome)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const here = new URL('..', import.meta.url).pathname;
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const out = arg('out') ?? `${here}../tmp/post-row-ui`;
const shots = process.argv.includes('--shots');
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
mkdirSync(out, { recursive: true });
const layout = (tab) => JSON.stringify({ type: 'pane', id: 'shots', tabs: [tab], active: tab });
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
const open = async (w, h, theme, tab) => {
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
    ([l]) => {
      globalThis.__lava89ActLog = [];
      new BroadcastChannel('lava89-act-log').onmessage = (e) =>
        globalThis.__lava89ActLog.push(e.data);
      localStorage.setItem('lkjstr:mock', '{"live":false}');
      localStorage.setItem('lkjstr:layout:main', l);
    },
    [layout(tab)],
  );
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  await page.goto(base);
  return { ctx, page };
};
const over = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
/** A tab was opened for exactly this event: its id is in what the page keeps of its tabs. */
const opened = (page, id) =>
  page
    .waitForFunction(
      (x) => Object.keys(localStorage).some((k) => (localStorage.getItem(k) ?? '').includes(x)),
      id,
      { timeout: 5000 },
    )
    .then(() => true)
    .catch(() => false);
const waitLog = async (page, want, ms = 14000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const log = await page.evaluate(() => globalThis.__lava89ActLog ?? []);
    if (log.some(want)) return log;
    await page.waitForTimeout(250);
  }
  return page.evaluate(() => globalThis.__lava89ActLog ?? []);
};
/** Picks the first Unicode emoji of the open picker that is not the heart; returns it. */
const pickOther = async (page) => {
  const cells = page.locator('.epick .ecell:not([data-emoji-url])');
  await cells.first().waitFor();
  await page.waitForTimeout(400); // the grid fills in steps; choose from what has settled
  // One evaluation reads and presses the same cell, so a refill cannot swap it in between.
  return page.evaluate(() => {
    const cell = [...document.querySelectorAll('.epick .ecell:not([data-emoji-url])')].find(
      (c) => c.textContent && !/^(❤️|❤|\+)$/.test(c.textContent),
    );
    cell?.click();
    return cell?.textContent ?? '';
  });
};

for (const [w, h] of (process.env.SIZES ?? '390x844,1440x900')
  .split(',')
  .map((x) => x.split('x').map(Number)))
  for (const theme of ['light', 'dark']) {
    const tag = (k) => `${k}-${w}-${theme}`;
    const run = async (k, tab, fn) => {
      let c;
      try {
        c = await open(w, h, theme, tab);
        await fn(c.page, tag(k));
      } catch (e) {
        failures.push(`${tag(k)}: ${String(e).split('\n')[0]}`);
      }
      if (shots && c) await c.page.screenshot({ path: `${out}/${tag(k)}.png` }).catch(() => {});
      await c?.ctx.close();
    };
    // Every act row: the mark at the row's edge, and Like, emoji, Repost, ⋯ in that order at its end.
    for (const [tab, row] of [
      ['notifications', '.notif[data-type="reaction"], .notif[data-type="repost"]'],
      ['activity', '.actrow[data-type="reaction"], .actrow[data-type="repost"]'],
    ])
      await run(`rows-${tab}`, tab, async (page, t) => {
        await page.waitForSelector('.actx-more');
        const rows = await page.evaluate((sel) => {
          const pad = (el) => parseFloat(getComputedStyle(el).paddingLeft);
          return [...document.querySelectorAll(sel)].slice(0, 6).map((r) => {
            const mark = r.querySelector(':scope > .nmark').getBoundingClientRect();
            const kids = [...r.querySelector('.actx').children].map((b) =>
              [...b.classList].find((c) => /^actx-(react|pick|repost|more)$/.test(c)),
            );
            const last = r.querySelector('.actx').lastElementChild.getBoundingClientRect();
            return {
              edge: Math.round(mark.left - r.getBoundingClientRect().left - pad(r)),
              order: kids.join(','),
              inside: last.right <= innerWidth,
            };
          });
        }, row);
        const bad = rows.filter(
          (r) =>
            r.edge > 2 || r.order !== 'actx-react,actx-pick,actx-repost,actx-more' || !r.inside,
        );
        if (!rows.length || bad.length) failures.push(`${t}: rows ${JSON.stringify(rows)}`);
        if (tab === 'notifications') {
          // The repost line over a note starts at the note's edge, not at its text.
          const line = await page.evaluate(() => {
            const l = document.querySelector('.note > .ctx.rline');
            const n = l?.closest('.note');
            return l && n
              ? l.getBoundingClientRect().left - n.querySelector('.av').getBoundingClientRect().left
              : 99;
          });
          if (line > 2) failures.push(`${t}: repost line indented ${line}px`);
        }
        if ((await over(page)) > 0) failures.push(`${t}: page overflows`);
      });
    // ⋯ on an act opens the act itself (by its own id), and offers its link and id.
    await run('menu', 'notifications', async (page, t) => {
      const more = page.locator('.notif[data-type="reaction"] .nfaces .actx-more').first();
      await more.waitFor();
      const id = await more.getAttribute('data-act');
      await more.click();
      const items = await page.locator('.menu [role="menuitem"], .menu button').allTextContents();
      if (items.length < 3) failures.push(`${t}: act menu ${JSON.stringify(items)}`);
      if (shots) await page.screenshot({ path: `${out}/${t}-open.png` });
      await page.locator('.menu [role="menuitem"], .menu button').first().click();
      if (!(await opened(page, id))) failures.push(`${t}: ⋯ did not open the act ${id}`);
    });
    // The quick reaction: chosen by holding the Like button, shown on it, sent with that emoji to the act's own id.
    await run('quick', 'notifications', async (page, t) => {
      const like = page.locator('.notif[data-type="repost"] .nfaces .actx-react').first();
      await like.waitFor();
      const id = await like.getAttribute('data-act');
      await like.click({ button: 'right' });
      const emoji = await pickOther(page);
      await page.waitForSelector('.actx-react .qface');
      const face = await like.locator('.qface').textContent();
      if (!face?.includes(emoji)) failures.push(`${t}: Like shows ${face}, not ${emoji}`);
      const notes = await page.locator('.note .act.a-heart .qface').count();
      if (!notes) failures.push(`${t}: a note's Like does not show the quick reaction`);
      await like.click();
      if ((await like.getAttribute('aria-pressed')) !== 'true') failures.push(`${t}: not pressed`);
      if (shots) await page.screenshot({ path: `${out}/${t}-pressed.png` });
      const log = await waitLog(page, (x) => x === `reaction ${id} ${emoji}`);
      if (!log.includes(`reaction ${id} ${emoji}`))
        failures.push(`${t}: ${emoji} not sent to ${id} ${JSON.stringify(log)}`);
      if (log.some((x) => x.startsWith('reaction') && !x.includes(emoji)))
        failures.push(`${t}: another reaction was sent ${JSON.stringify(log)}`);
      // Pressed again on the reader's own, it is taken back by the same id, also while the reaction is still being
      // sent: the press shows at once and the deletion follows the relay's answer (it used to be dropped).
      await like.click();
      if ((await like.getAttribute('aria-pressed')) !== 'false')
        failures.push(`${t}: the take-back does not show at once`);
      const gone = await waitLog(page, (x) => x === `delete:reaction ${id}`, 5000);
      if (!gone.includes(`delete:reaction ${id}`)) failures.push(`${t}: undo not sent`);
    });
    // The cut marker: one quiet line inside the nested card, and it opens the rest.
    await run('cut', 'notifications', async (page, t) => {
      const cut = page.locator('.notif .cline.c-cut').first();
      await cut.scrollIntoViewIfNeeded();
      const shape = await cut.evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          h: el.getBoundingClientRect().height,
          border: s.borderTopWidth,
          id: el.dataset.contextId,
          text: el.textContent,
        };
      });
      if (shape.h > 26 || shape.border !== '0px' || !shape.text)
        failures.push(`${t}: cut ${JSON.stringify(shape)}`);
      if (shots) await page.screenshot({ path: `${out}/${t}-shown.png` });
      await cut.locator('button').click();
      if (!(await opened(page, shape.id))) failures.push(`${t}: cut did not open ${shape.id}`);
    });
    // A reply notification uses the ordinary timeline parent face and spacing.
    await run('reply', 'notifications', async (page, t) => {
      const pair = page
        .locator('.view[data-kind="notifications"] .list > .note:has(> .rparent)')
        .first();
      await pair.scrollIntoViewIfNeeded();
      const m = await pair.evaluate((n) => {
        const p = n.querySelector(':scope > .rparent');
        const text = p.querySelector('.rpbody').getBoundingClientRect();
        const head = n.querySelector(':scope > .nrow .nhead').getBoundingClientRect();
        return {
          parentFace: p.querySelector('.av').getBoundingClientRect().width,
          replyFace: n.querySelector(':scope > .nrow .av').getBoundingClientRect().width,
          gap: Math.round(head.top - text.bottom),
        };
      });
      if (m.parentFace !== m.replyFace || m.gap !== 22)
        failures.push(`${t}: reply ${JSON.stringify(m)}`);
    });
    // Settings: the reaction button is chosen there too, and Reset brings back the heart.
    await run('settings', 'settings', async (page, t) => {
      const entry = page.locator('[data-entry="quickReaction"]');
      await entry.scrollIntoViewIfNeeded();
      await entry.locator('.squick').click();
      const emoji = await pickOther(page);
      const face = await entry.locator('.squick-face').textContent();
      if (!face?.includes(emoji)) failures.push(`${t}: entry shows ${face}, not ${emoji}`);
      if (shots) await page.screenshot({ path: `${out}/${t}-chosen.png` });
      await entry.locator('.sreset').click();
      if (!(await entry.locator('.squick-face .i-heart, .squick-face svg').count()))
        failures.push(`${t}: Reset did not bring back the heart`);
    });
  }
await browser.close();
server.kill();
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('ok post-row-ui');
