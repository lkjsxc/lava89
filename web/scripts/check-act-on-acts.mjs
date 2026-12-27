// React and repost on reactions and reposts, on one row (owner, 2026-12-03).
// node scripts/check-act-on-acts.mjs [--out=DIR] [--shots]   (build first: node scripts/build.ts; LAVA89_CHROME names Chrome)
// At 390 and 1440 px, light and dark, on the mock engine: every row stays one line with its controls inside it, long
// names give way before the controls and the time, react and repost publish with the ACT id (the mock's act log),
// Undo means never sent, and a row without an exact id is drawn disabled and sends nothing.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const here = new URL('..', import.meta.url).pathname;
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const out = arg('out') ?? `${here}../tmp/act-on-acts`;
const shots = process.argv.includes('--shots');
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
mkdirSync(out, { recursive: true });
const LONG =
  'Bartholomew Maximilian Featherstonehaugh-Wells Bartholomew Maximilian Featherstonehaugh-Wells';
const layout = (tab) => JSON.stringify({ type: 'pane', id: 'shots', tabs: [tab], active: tab });
const failures = [];
const server = spawn(
  process.execPath,
  [`${here}scripts/serve.ts`, '--port=0', '--test-relay=ws://127.0.0.1:1'],
  {
    stdio: 'pipe',
  },
);
const base = await new Promise((done, fail) => {
  server.stdout?.once('data', (d) => done(String(d).trim()));
  server.once('error', fail);
});
const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
const open = async (w, h, theme, init) => {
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
    ([m, l]) => {
      globalThis.__lava89ActLog = [];
      new BroadcastChannel('lava89-act-log').onmessage = (e) =>
        globalThis.__lava89ActLog.push(e.data);
      localStorage.setItem('lkjstr:mock', m);
      if (l) localStorage.setItem('lkjstr:layout:main', l);
    },
    [init.mock ?? '{"live":false}', init.tab ? layout(init.tab) : ''],
  );
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  await page.goto(base + (init.path ?? ''));
  return { ctx, page };
};
const over = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
/** One row: its sentence is one line, its controls and time sit inside the row's box and the viewport. */
const rowShape = ([row, rowSel, lineSel]) => {
  const el = document.querySelector(row);
  const box = el.querySelector(rowSel).getBoundingClientRect();
  const line = el.querySelector(lineSel);
  const lh = parseFloat(getComputedStyle(line).lineHeight) || 20;
  const controls = [...el.querySelectorAll(`${rowSel} .actx-btn`)].map((b) =>
    b.getBoundingClientRect(),
  );
  const time = el.querySelector(`${rowSel} time`)?.getBoundingClientRect();
  const inside = (b) =>
    b.top >= box.top - 1 && b.bottom <= box.bottom + 1 && b.right <= innerWidth && b.left >= 0;
  return {
    rowH: Math.round(box.height),
    lh: Math.round(lh * 10) / 10,
    oneLine: line.getBoundingClientRect().height <= lh * 1.4 && box.height <= lh * 1.4 + 6,
    controls: controls.length,
    inside: controls.every(inside),
    wide: controls.every((b) => b.width >= 20 && b.height >= 18),
    timeInside:
      !time ||
      (time.right <= innerWidth && time.top >= box.top - 1 && time.bottom <= box.bottom + 1),
    controlsLast: !time || controls.every((b) => b.left >= time.left),
  };
};
const bad = (r, n) =>
  !r.oneLine || r.controls !== n || !r.inside || !r.wide || !r.timeInside || !r.controlsLast;
const waitLog = async (page, want, ms = 14000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const log = await page.evaluate(() => globalThis.__lava89ActLog ?? []);
    if (want(log)) return log;
    await page.waitForTimeout(250);
  }
  return page.evaluate(() => globalThis.__lava89ActLog ?? []);
};

for (const [w, h] of (process.env.SIZES ?? '390x844,1440x900')
  .split(',')
  .map((x) => x.split('x').map(Number)))
  for (const theme of ['light', 'dark']) {
    const tag = (k) => `${k}-${w}-${theme}`;
    const run = async (k, init, fn) => {
      let c;
      try {
        c = await open(w, h, theme, init);
        await fn(c.page, tag(k));
      } catch (e) {
        failures.push(`${tag(k)}: ${String(e).split('\n')[0]}`);
      }
      if (shots && c) await c.page.screenshot({ path: `${out}/${tag(k)}.png` }).catch(() => {});
      await c.ctx?.close();
    };
    // Rows of each surface: one line, controls inside, long names, no horizontal overflow.
    const rows = [
      [
        'notif-reaction-on-reaction',
        'notifications',
        '.notif[data-type="reaction"]',
        '.nfaces',
        '.nfaces > .nwho',
        '.nwho .name',
        4,
      ],
      [
        'notif-repost-on-reaction',
        'notifications',
        '.notif[data-type="repost"]',
        '.nfaces',
        '.nfaces > .nwho',
        '.nwho .name',
        4,
      ],
      [
        'activity-reaction',
        'activity',
        '.actrow[data-type="reaction"]',
        '.nfaces',
        '.nfaces > .nwho',
        '.nwho .name',
        4,
      ],
      [
        'activity-repost',
        'activity',
        '.actrow[data-type="repost"]',
        '.nfaces',
        '.nfaces > .nwho',
        '.nwho .name',
        4,
      ],
    ];
    for (const [k, tab, row, rowSel, lineSel, nameSel, n] of rows)
      await run(k, { tab }, async (page, t) => {
        await page.waitForSelector(`${row} .actx-btn`);
        const plain = await page.evaluate(rowShape, [row, rowSel, lineSel]);
        if (bad(plain, n)) failures.push(`${t}: row ${JSON.stringify(plain)}`);
        await page.evaluate(
          ([sel, name]) => {
            for (const e of document.querySelectorAll(sel)) e.textContent = name;
          },
          [nameSel, LONG],
        );
        const long = await page.evaluate(rowShape, [row, rowSel, lineSel]);
        if (bad(long, n)) failures.push(`${t}: long names ${JSON.stringify(long)}`);
        if ((await over(page)) > 0) failures.push(`${t}: page overflows`);
        console.log(t, JSON.stringify(long));
      });
    // The act context line above a reacted or reposted note (a profile's Reactions and Reposts) and the repost line.
    await run('ctx', { tab: 'notifications' }, async (page, t) => {
      await page.waitForSelector('.ctx .actx-more'); // always shown; a phone folds the rest of a notification's repost line
      await page.evaluate((n) => {
        for (const e of document.querySelectorAll('.ctx .name')) e.textContent = n;
      }, LONG);
      const r = await page.evaluate(() =>
        [...document.querySelectorAll('.ctx:has(.actx)')].slice(0, 4).map((c) => {
          const b = c.getBoundingClientRect();
          const lh = parseFloat(getComputedStyle(c).lineHeight) || 17;
          return {
            h: Math.round(b.height),
            oneRow: b.height <= lh * 1.4 + 6,
            // A phone notification's repost line hides all but ⋯ (the fold run below).
            inside: [...c.querySelectorAll('.actx-btn')].every((x) => {
              if (!x.getClientRects().length) return true;
              const q = x.getBoundingClientRect();
              return q.right <= innerWidth && q.top >= b.top - 1 && q.bottom <= b.bottom + 1;
            }),
          };
        }),
      );
      if (!r.length || r.some((x) => !x.oneRow || !x.inside))
        failures.push(`${t}: ctx ${JSON.stringify(r)}`);
      if ((await over(page)) > 0) failures.push(`${t}: page overflows`);
    });
    await run('profile', { path: '/p/aoi' }, async (page, t) => {
      await page
        .getByRole('tab', { name: /Reactions|リアクション/ })
        .first()
        .click();
      await page.waitForSelector('.act-context .actx-btn');
      await page.evaluate((n) => {
        for (const e of document.querySelectorAll('.act-context .name')) e.textContent = n;
      }, LONG);
      const r = await page.evaluate(() =>
        [...document.querySelectorAll('.act-context')].slice(0, 3).map((c) => {
          const b = c.getBoundingClientRect();
          // The row is as tall as its tallest part (a touch screen's chips are 36px): the controls add nothing.
          const tall = Math.max(...[...c.children].map((k) => k.getBoundingClientRect().height));
          const buttons = [...c.querySelectorAll('.actx-btn')];
          const tops = new Set(buttons.map((x) => Math.round(x.getBoundingClientRect().top)));
          return {
            h: Math.round(b.height - Math.max(tall, 30) + 30),
            // An act on an act (two marks) may move its controls under the phrase at 390px (act-short.css), together.
            onAct: c.querySelectorAll(':scope > .act-chip').length > 1,
            together: tops.size === 1,
            inside: buttons.every((x) => x.getBoundingClientRect().right <= innerWidth),
            n: buttons.length,
          };
        }),
      );
      const tooTall = (x) => x.h > (x.onAct ? 60 : 30);
      if (!r.length || r.some((x) => tooTall(x) || !x.together || !x.inside || x.n !== 4))
        failures.push(`${t}: act context ${JSON.stringify(r)}`);
      if ((await over(page)) > 0) failures.push(`${t}: page overflows`);
    });
    // Reactors list: each reactor's own controls inside its row.
    await run('reactors', { tab: 'global' }, async (page, t) => {
      await page.locator('.reactors-toggle').first().click();
      await page.waitForSelector('.rgroup .actx-more') /* a phone folds the others into it */;
      const r = await page.evaluate(() =>
        [...document.querySelectorAll('.ractor')].slice(0, 6).map((a) => {
          const b = a.getBoundingClientRect();
          return {
            h: Math.round(b.height),
            inside: [...a.querySelectorAll('.actx-btn')].every(
              (x) => x.getBoundingClientRect().right <= innerWidth,
            ),
            n: a.querySelectorAll('.actx-btn').length,
          };
        }),
      );
      if (!r.length || r.some((x) => x.h > 41 || !x.inside || x.n !== 4))
        failures.push(`${t}: reactor ${JSON.stringify(r)}`);
      if ((await over(page)) > 0) failures.push(`${t}: page overflows`);
    });
    // Publishing with the ACT id: react and repost on a reaction-on-reaction notification, on a repost row and on an
    // Activity row; the act log (mock only) holds the exact id, pressed state shows, and pressing again undoes it.
    await run('publish', { tab: 'notifications' }, async (page, t) => {
      const press = (sel) => page.locator(sel).first().click();
      const id = (sel) => page.locator(sel).first().getAttribute('data-act');
      const aria = (sel) => page.locator(sel).first().getAttribute('aria-pressed');
      const a = '.notif[data-type="reaction"] .nfaces .actx-react';
      const b = '.notif[data-type="repost"] .nfaces .actx-repost';
      await page.waitForSelector(a);
      const [ida, idb] = [await id(a), await id(b)];
      if (!/^[0-9a-f]{64}$/.test(ida ?? '') || !/^[0-9a-f]{64}$/.test(idb ?? ''))
        failures.push(`${t}: no exact act id`);
      await press(a);
      await press(b);
      if ((await aria(a)) !== 'true' || (await aria(b)) !== 'true')
        failures.push(`${t}: not pressed after the press`);
      const log = await waitLog(
        page,
        (l) => l.includes(`reaction ${ida} ❤️`) && l.includes(`repost ${idb}`),
      );
      if (!log.includes(`reaction ${ida} ❤️`))
        failures.push(`${t}: react not sent with the act id ${JSON.stringify(log)}`);
      if (!log.includes(`repost ${idb}`))
        failures.push(`${t}: repost not sent with the act id ${JSON.stringify(log)}`);
      if (await page.locator('.toast').count()) failures.push(`${t}: publication showed a toast`);
      if ((await aria(a)) !== 'true') failures.push(`${t}: pressed state lost after the publish`);
      // Removing a sent reaction deletes by the same act id.
      await page.locator(`${a}[aria-busy="true"]`).first().waitFor({ state: 'detached' });
      await press(a);
      const gone = await waitLog(page, (l) => l.includes(`delete:reaction ${ida}`), 4000);
      if (!gone.includes(`delete:reaction ${ida}`))
        failures.push(`${t}: undo of a sent reaction missing ${JSON.stringify(gone)}`);
      await page
        .waitForFunction(
          (x) => document.querySelector(x)?.getAttribute('aria-pressed') === 'false',
          a,
        )
        .catch(() => {});
      if ((await aria(a)) !== 'false') failures.push(`${t}: still pressed after undo`);
      if (shots) await page.screenshot({ path: `${out}/${t}.png` });
    });
    // Phone (owner Claude, 2026-12-09): a notification's repost line keeps only ⋯, which then leads with React, Emoji
    // and Repost acting on the repost's own id. Wide screens keep the four buttons and the plain menu.
    await run('fold', { tab: 'notifications' }, async (page, t) => {
      const line = page.locator('.notif .nsrc .rline:has(.actx-react[data-act])').first();
      await line.waitFor();
      const shown = await line.locator('.actx-btn:visible').count();
      const id = await line.locator('.actx-react').getAttribute('data-act');
      const phone = w < 760;
      if (shown !== (phone ? 1 : 4)) failures.push(`${t}: ${shown} controls shown`);
      const items = async () => {
        await line.locator('.actx-more').click();
        const menu = page.locator('.menu:visible').last();
        await menu.waitFor();
        return menu;
      };
      const menu = await items();
      const labels = await menu.getByRole('menuitem').allInnerTexts();
      const lead = labels.slice(0, 3).join(' | ');
      if (phone !== /React to/.test(lead) || phone !== /React with an emoji/.test(lead))
        failures.push(`${t}: menu ${JSON.stringify(labels)}`);
      if (!phone) return void (await page.keyboard.press('Escape'));
      await menu.getByRole('menuitem').nth(0).click();
      await (await items()).getByRole('menuitem').nth(2).click();
      const log = await waitLog(
        page,
        (l) => l.includes(`reaction ${id} ❤️`) && l.includes(`repost ${id}`),
      );
      if (!log.includes(`reaction ${id} ❤️`) || !log.includes(`repost ${id}`))
        failures.push(`${t}: menu acts not sent with the repost id ${JSON.stringify(log)}`);
      await (await items()).getByRole('menuitem').nth(1).click();
      if (!(await page.locator('.epick').count()))
        failures.push(`${t}: Emoji did not open the picker`);
    });
    await run('publish-activity', { tab: 'activity' }, async (page, t) => {
      const sel = '.actrow[data-type="repost"] .nfaces .actx-repost';
      await page.waitForSelector(sel);
      const id = await page.locator(sel).first().getAttribute('data-act');
      await page.locator(sel).first().click();
      if ((await page.locator(sel).first().getAttribute('aria-pressed')) !== 'true')
        failures.push(`${t}: not pressed`);
      const log = await waitLog(page, (l) => l.includes(`repost ${id}`));
      if (!log.includes(`repost ${id}`))
        failures.push(`${t}: Activity repost not sent with the act id ${JSON.stringify(log)}`);
      if (log.some((x) => !x.endsWith(id)))
        failures.push(`${t}: something else was sent ${JSON.stringify(log)}`);
    });
    // An old cache row has no exact id: disabled, and a press sends nothing (never the note under it).
    await run(
      'legacy',
      { tab: 'notifications', mock: '{"live":false,"legacyActs":true}' },
      async (page, t) => {
        await page.waitForSelector('.notif .actx-more');
        // Every control is off. ⋯ held only the act's moment (7fad94f79), which the time beside opens, so a
        // single-item menu is gone with it (scripts/check-menus.ts).
        const all = await page.evaluate(() =>
          [...document.querySelectorAll('.nfaces .actx-btn')].map((x) =>
            x.getAttribute('aria-disabled'),
          ),
        );
        if (!all.length || all.some((x) => x !== 'true'))
          failures.push(`${t}: not all disabled ${JSON.stringify(all)}`);
        await page.locator('.nfaces .actx-more').first().click({ force: true });
        await page.waitForTimeout(300);
        if (await page.locator('.menu:visible').count())
          failures.push(`${t}: legacy ⋯ still opens a menu`);
        if (!(await page.locator('.nfaces .tmoment').count()))
          failures.push(`${t}: legacy row has no time button for its moment`);
        await page.keyboard.press('Escape');
        await page.locator('.nfaces .actx-btn:visible').first().click({ force: true });
        await page.waitForTimeout(500);
        const log = await page.evaluate(() => globalThis.__lava89ActLog ?? []);
        if (log.length || (await page.locator('.toast.undo').count()))
          failures.push(`${t}: a disabled control sent ${JSON.stringify(log)}`);
      },
    );
  }
await browser.close();
server.kill();
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('ok act-on-acts');
