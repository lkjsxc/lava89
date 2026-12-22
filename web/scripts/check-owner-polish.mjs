// Owner polish (2026-12-02): long display names and NIP-05 domains, one-row reactions, 24-hour clock.
// node scripts/check-owner-polish.mjs [--out=DIR] [--shots]   (build first: node scripts/build.ts; LAVA89_CHROME names Chrome)
// It stretches a drawn name to 44 characters and a NIP-05 domain to 48 (the layout is what is under test, so the
// text is set on the drawn nodes), then measures each surface at 390 and 1440 px, light and dark.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const here = new URL('..', import.meta.url).pathname;
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const out = arg('out') ?? `${here}../tmp/owner-polish`;
const shots = process.argv.includes('--shots');
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
mkdirSync(out, { recursive: true });
const LONGNAME = process.env.NAME ?? 'Bartholomew Maximilian Featherstonehaugh-Wells';
const LONGNIP = 'bartholomew@a-remarkably-long-subdomain.example-organisation.international';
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
/** Sets every drawn name and NIP-05 in `root` to the long text. */
const stretch = ([sel, name, nip]) => {
  for (const el of document.querySelectorAll(`${sel} .name`)) el.textContent = name;
  for (const el of document.querySelectorAll(`${sel} .nip`)) {
    const t = [...el.childNodes].filter((n) => n.nodeType === 3).pop();
    if (t) t.textContent = nip;
    else el.append(nip);
  }
};
/** Name measure: what the name shows, whether its first word is whole, the NIP-05's state and the overflow. */
const measure = ([headSel]) => {
  const rows = [...document.querySelectorAll(headSel)]
    .filter((e) => e.getClientRects().length)
    .slice(0, 4);
  return rows.map((head) => {
    const name = head.querySelector(':scope > .name');
    const nip = head.querySelector(':scope > .nip');
    const word = document.createRange();
    word.selectNodeContents(name);
    const first = name.textContent.split(/[\s-]/)[0];
    const probe = document.createElement('span');
    probe.style.cssText =
      'position:absolute;visibility:hidden;white-space:nowrap;font:inherit;font-weight:inherit';
    probe.textContent = first;
    name.append(probe);
    const firstW = probe.getBoundingClientRect().width;
    probe.remove();
    return {
      nameW: Math.round(name.clientWidth),
      nameScroll: name.scrollWidth,
      firstW: Math.round(firstW),
      nipW: nip ? Math.round(nip.clientWidth) : 0,
      nipShown: nip
        ? nip.getClientRects().length > 0 && getComputedStyle(nip).display !== 'none'
        : false,
      nipClipped: nip ? nip.scrollWidth > nip.clientWidth : false,
      headW: Math.round(head.clientWidth),
      headOver: head.scrollWidth - head.clientWidth,
      nameSpace: Math.round((name.clientWidth / Math.max(1, head.clientWidth)) * 100),
    };
  });
};
const scenes = [
  {
    id: 'note',
    tab: 'global',
    head: '.view .note .nhead',
    ready: '.note .nhead .nip',
    set: ['.view .nhead'],
  },
  {
    id: 'thread',
    path: `/n/note1${(await import('../src/engine/mock/world.ts')).idOf(7004).slice(0, 58)}`,
    mock: '{"live":false,"threads":true}',
    head: '.view[data-kind="thread"] .nhead',
    ready: '.th-focus .nhead .nip',
    set: ['.view[data-kind="thread"] .nhead'],
  },
  { id: 'notif', tab: 'notifications', ready: '.notif', set: ['.notif .nwho'], after: 'notif' },
  {
    id: 'activity',
    tab: 'activity',
    ready: '.actrow',
    set: ['.actrow .nwho'],
    after: 'activity',
  },
  { id: 'people', tab: 'search', ready: '.view[data-kind="search"]', set: ['.person .nhead'] },
];
for (const [w, h] of (process.env.SIZES ?? '390x844,1440x900')
  .split(',')
  .map((x) => x.split('x').map(Number)))
  for (const theme of ['light', 'dark'])
    for (const s of scenes) {
      const tag = `${s.id}-${w}-${theme}`;
      const ctx = await browser.newContext({
        viewport: { width: w, height: h },
        colorScheme: theme,
      });
      await ctx.route('**/*', (r) =>
        r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
      );
      await ctx.routeWebSocket('**/*', (x) => x.close());
      await ctx.addInitScript(
        ([m, l]) => {
          localStorage.setItem('lkjstr:mock', m);
          if (l) localStorage.setItem('lkjstr:layout:main', l);
        },
        [s.mock ?? '{"live":false}', s.tab ? layout(s.tab) : ''],
      );
      const page = await ctx.newPage();
      page.setDefaultTimeout(8000);
      try {
        await page.goto(base + (s.path ?? ''));
        await page.waitForSelector(s.ready);
        await page.waitForTimeout(400);
        if (s.head) {
          await page.evaluate(stretch, [s.set[0], LONGNAME, LONGNIP]);
          const m = await page.evaluate(measure, [s.head]);
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          );
          if (!m.length) failures.push(`${tag}: no rows`);
          for (const r of m) {
            if (r.nameW < r.firstW)
              failures.push(`${tag}: name clipped inside its first word ${JSON.stringify(r)}`);
            if (r.nipShown && !r.nipClipped && r.nipW > r.headW / 2)
              failures.push(`${tag}: nip not cut ${JSON.stringify(r)}`);
            if (r.nipShown && r.nipW > 0 && r.nameScroll > r.nameW + 1)
              failures.push(`${tag}: name cut while the nip shows ${JSON.stringify(r)}`);
            if (r.headOver > 0) failures.push(`${tag}: head overflows ${JSON.stringify(r)}`);
          }
          if (overflow > 0) failures.push(`${tag}: page overflows by ${overflow}`);
          console.log(tag, JSON.stringify(m[0]));
        }
        if (shots) await page.screenshot({ path: `${out}/${tag}.png` });
      } catch (e) {
        failures.push(`${tag}: ${String(e).split('\n')[0]}`);
      }
      await ctx.close();
    }

// ---- one-row reactions, mentions, picker, profile, clock -------------------------------------------------------
const MENTIONS = [
  '山田太郎山田太郎山田太郎山田太郎山田太郎山田太郎山田太郎山田太郎山田太郎山田太郎',
  '🌋🌊🔥🌋🌊🔥🌋🌊🔥🌋🌊🔥🌋🌊🔥🌋🌊🔥🌋🌊🔥🌋🌊🔥',
  'Pneumonoultramicroscopicsilicovolcanoconiosisxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
];
const fresh = async (w, h, theme, init) => {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    colorScheme: theme,
    hasTouch: w < 600,
    isMobile: false,
  });
  await ctx.route('**/*', (r) =>
    r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 204, body: '' }),
  );
  await ctx.routeWebSocket('**/*', (x) => x.close());
  await ctx.addInitScript(
    ([m, l]) => {
      localStorage.setItem('lkjstr:mock', m);
      if (l) localStorage.setItem('lkjstr:layout:main', l);
    },
    [init.mock ?? '{"live":false,"threads":true}', init.tab ? layout(init.tab) : ''],
  );
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(base + (init.path ?? ''));
  return { ctx, page };
};
const pageOver = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
for (const [w, h] of (process.env.SIZES ?? '390x844,1440x900')
  .split(',')
  .map((x) => x.split('x').map(Number)))
  for (const theme of ['light', 'dark']) {
    const tag = (k) => `${k}-${w}-${theme}`;
    const run = async (k, init, fn) => {
      let c;
      try {
        c = await fresh(w, h, theme, init);
        await fn(c.page, tag(k));
      } catch (e) {
        failures.push(`${tag(k)}: ${String(e).split('\n')[0]}`);
      }
      if (shots && c) await c.page.screenshot({ path: `${out}/${tag(k)}.png` }).catch(() => {});
      await c.ctx?.close();
    };
    // Reactions: the type mark, the faces, the sentence and the time are one row; the sentence never wraps.
    for (const [k, tab, row, line] of [
      ['notif', 'notifications', '.notif[data-type="reaction"]', '.nfaces > .nwho'],
      ['notif-repost', 'notifications', '.notif[data-type="repost"]', '.nfaces > .nwho'],
      ['activity', 'activity', '.actrow[data-type="reaction"]', '.nfaces > .nwho'],
      ['activity-repost', 'activity', '.actrow[data-type="repost"]', '.nfaces > .nwho'],
    ])
      await run(`row-${k}`, { tab }, async (page, t) => {
        await page.waitForSelector(row);
        await page.evaluate(
          ([sel, name]) => {
            for (const e of document.querySelectorAll(`${sel} .name`)) e.textContent = name;
          },
          [line, LONGNAME + ' ' + LONGNAME],
        );
        const r = await page.evaluate(
          ([row, line]) => {
            const el = document.querySelector(row);
            const mark = el.querySelector('.nmark').getBoundingClientRect();
            const ln = el.querySelector(line);
            const b = ln.getBoundingClientRect();
            const time = el.querySelector('time').getBoundingClientRect();
            const lh = parseFloat(getComputedStyle(ln).lineHeight) || 20;
            return {
              oneLine: b.height <= lh * 1.4,
              sameRow: b.top < mark.bottom && b.bottom > mark.top && time.top < mark.bottom,
              markRight: mark.right <= b.left + 1,
              clipped: ln.scrollWidth > ln.clientWidth,
              within: b.right <= innerWidth,
            };
          },
          [row, line],
        );
        if (!r.oneLine || !r.sameRow || !r.markRight || !r.within)
          failures.push(`${t}: reaction not on one row ${JSON.stringify(r)}`);
        if ((await pageOver(page)) > 0) failures.push(`${t}: page overflows`);
        console.log(t, JSON.stringify(r));
      });
    // The act context above a reacted or reposted note (a single flex line that can take a trailing control).
    await run('ctx', { tab: 'notifications' }, async (page, t) => {
      await page.waitForSelector('.ctx');
      await page.evaluate((n) => {
        for (const e of document.querySelectorAll('.ctx .name')) e.textContent = n;
      }, `${LONGNAME} ${LONGNAME}`);
      const r = await page.evaluate(() =>
        [...document.querySelectorAll('.ctx')].map((c) => {
          const b = c.getBoundingClientRect();
          const tops = [...c.children].map((x) => x.getBoundingClientRect());
          return {
            h: Math.round(b.height),
            oneRow: tops.every((x) => x.top < b.bottom && x.bottom > b.top),
            within: b.right <= innerWidth,
            flex:
              getComputedStyle(c).display === 'flex' && getComputedStyle(c).flexWrap === 'nowrap',
          };
        }),
      );
      if (!r.length || r.some((x) => x.h > 30 || !x.oneRow || !x.within || !x.flex))
        failures.push(`${t}: act context not one row ${JSON.stringify(r)}`);
      if ((await pageOver(page)) > 0) failures.push(`${t}: page overflows`);
    });
    // Reactors disclosure: every line has its mark and stays one line however long the name.
    await run('reactors', { tab: 'global' }, async (page, t) => {
      await page.waitForSelector('.reactors-toggle');
      await page.locator('.reactors-toggle').first().click();
      await page.waitForSelector('.rgroup');
      await page.evaluate(
        (n) => {
          for (const e of document.querySelectorAll('.rgroup .name')) e.textContent = n;
        },
        LONGNAME + ' ' + LONGNAME,
      );
      const r = await page.evaluate(() =>
        [...document.querySelectorAll('.ractor')].map((g) => {
          const m = g.querySelector('.rgmark').getBoundingClientRect(),
            a = g.querySelector('.rperson').getBoundingClientRect();
          return {
            sameRow: a.top < m.bottom && a.bottom > m.top,
            oneLine: a.height <= 41, // a finger's line on a phone
            right: a.right <= g.getBoundingClientRect().right + 1,
          };
        }),
      );
      if (!r.length || r.some((x) => !x.sameRow || !x.oneLine || !x.right))
        failures.push(`${t}: reactors wrap ${JSON.stringify(r)}`);
      if ((await pageOver(page)) > 0) failures.push(`${t}: page overflows`);
    });
    // Inline mentions: bounded, a link, titled; the link opens the profile, whose stats row has no Their Home.
    await run('mention', { tab: 'global' }, async (page, t) => {
      await page.waitForSelector('.view .lnk.mnt');
      const r = await page.evaluate((names) => {
        const links = [...document.querySelectorAll('.view .lnk.mnt')].slice(0, 3);
        links.forEach((l, i) => {
          l.textContent = names[i % names.length];
        });
        return links.map((l) => {
          const b = l.getBoundingClientRect(),
            c = (l.closest('.text') ?? l.closest('.nmain')).getBoundingClientRect();
          return {
            w: Math.round(b.width),
            max: Math.round(c.width),
            em: parseFloat(getComputedStyle(l).fontSize) * 14,
            cut: l.scrollWidth > l.clientWidth,
            title: l.title,
            tag: l.tagName,
            inside: b.right <= c.right + 1,
          };
        });
      }, MENTIONS);
      if (!r.length) failures.push(`${t}: no inline mention`);
      for (const x of r)
        if (
          x.tag !== 'BUTTON' ||
          !x.title.startsWith('@') ||
          !x.inside ||
          x.w > x.em + 2 ||
          x.w > x.max
        )
          failures.push(`${t}: mention unbounded ${JSON.stringify(x)}`);
      if ((await pageOver(page)) > 0) failures.push(`${t}: page overflows`);
      console.log(t, JSON.stringify(r[0]));
      await page.locator('.view .lnk.mnt').first().click();
      await page.waitForSelector('.view[data-kind="profile"]:visible .profile');
      const stats = await page
        .locator('.view[data-kind="profile"]:visible .pstats')
        .evaluate((s) => {
          return {
            text: s.textContent,
            over: s.scrollWidth - s.clientWidth,
            buttons: [...s.children].map((c) => c.textContent),
          };
        });
      if (/Their Home|この人のホーム/.test(stats.text) || stats.over > 0)
        failures.push(`${t}: profile stats ${JSON.stringify(stats)}`);
      if ((await pageOver(page)) > 0) failures.push(`${t}: profile overflows`);
      // The three-dot menu still opens Their Home of that person.
      const who = (
        await page
          .locator('.view[data-kind="profile"]:visible .profile .pname')
          .first()
          .textContent()
      )?.trim();
      await page
        .locator('.view[data-kind="profile"]:visible .profile button[aria-label]:has(.i)')
        .last()
        .click();
      await page.getByRole('menuitem', { name: /Their Home|この人のホーム/ }).click();
      await page.waitForSelector('.view[data-kind="their-home"]:visible');
      const tab = await page.locator('.tab.active[data-view^="their-home"]').getAttribute('title');
      if (!who || !tab || !tab.includes(who.split(/\s/)[0]))
        failures.push(`${t}: Their Home opened "${tab}" for "${who}"`);
    });
    // Profile header with a long name and NIP-05.
    await run('profile', { tab: 'global' }, async (page, t) => {
      await page.waitForSelector('.view .lnk.mnt');
      await page.locator('.view .lnk.mnt').first().click();
      await page.waitForSelector('.view[data-kind="profile"]:visible .profile .nip');
      await page.evaluate(
        ([n, nip]) => {
          for (const e of document.querySelectorAll('.profile .pname bdi')) e.textContent = n;
          for (const e of document.querySelectorAll('.profile .nip')) {
            const x = [...e.childNodes].filter((c) => c.nodeType === 3).pop();
            x ? (x.textContent = nip) : e.append(nip);
          }
        },
        [LONGNAME, LONGNIP],
      );
      const r = await page.evaluate(() => {
        const p = document.querySelector('.profile'),
          n = p.querySelector('.nip');
        const b = p.querySelector('.pbtns');
        return {
          over: p.scrollWidth - p.clientWidth,
          btnsOver: b.scrollWidth - b.clientWidth,
          title: n.title,
          stats: p.querySelector('.pstats').scrollWidth - p.querySelector('.pstats').clientWidth,
        };
      });
      if (r.over > 0 || r.btnsOver > 0 || r.stats > 0 || !r.title)
        failures.push(`${t}: profile header ${JSON.stringify(r)}`);
      if ((await pageOver(page)) > 0) failures.push(`${t}: profile overflows`);
    });
    // The mention picker over the Post field.
    await run('picker', { tab: 'compose' }, async (page, t) => {
      const field = page.locator('.view[data-kind="compose"]:visible textarea').first();
      await field.waitFor();
      await field.focus();
      await field.pressSequentially('@', { delay: 30 });
      await page.waitForSelector('.mention-menu:not([hidden]) [role="option"]');
      await page.evaluate((names) => {
        [...document.querySelectorAll('.mention-menu [role="option"]')].forEach((o, i) => {
          o.querySelector('b').textContent = names[i % names.length];
          o.querySelector('small').textContent = 'long@' + 'subdomain.'.repeat(6) + 'example.org';
        });
      }, MENTIONS);
      const r = await page.evaluate(() => {
        const m = document.querySelector('.mention-menu').getBoundingClientRect();
        return [...document.querySelectorAll('.mention-menu [role="option"]')].map((o) => {
          const b = o.querySelector('b'),
            r = o.getBoundingClientRect();
          return {
            over: o.scrollWidth - o.clientWidth,
            cut: b.scrollWidth > b.clientWidth,
            ellipsis: getComputedStyle(b).textOverflow,
            title: o.title,
            inView: r.right <= innerWidth && m.right <= innerWidth + 1,
          };
        });
      });
      if (
        !r.length ||
        r.some((x) => x.over > 0 || !x.cut || x.ellipsis !== 'ellipsis' || !x.title || !x.inView)
      )
        failures.push(`${t}: picker ${JSON.stringify(r)}`);
      if ((await pageOver(page)) > 0) failures.push(`${t}: page overflows`);
    });
  }
// The Clock napplet: HH:MM, no seconds readout, tip dot or caption, no 12h control, in a phone tile and a small tile.
{
  const file = `file://${here}../napplets/clock.html`;
  for (const [w, h] of [
    [390, 780],
    [300, 220],
  ])
    for (const theme of ['light', 'dark']) {
      const t = `clock-${w}x${h}-${theme}`;
      const ctx = await browser.newContext({
        viewport: { width: w, height: h },
        colorScheme: theme,
        locale: 'en-US',
        timezoneId: 'Asia/Tokyo',
      });
      const page = await ctx.newPage();
      try {
        await page.goto(file);
        await page.waitForFunction(() =>
          /^\d\d:\d\d$/.test(document.querySelector('#time')?.textContent ?? ''),
        );
        const r = await page.evaluate(() => {
          const row = document.querySelector('.clockrow');
          return {
            text: row.textContent,
            over: row.scrollWidth - row.clientWidth,
            controls: document.querySelectorAll('.mode, [data-format], #ampm, button').length,
            docOver: document.documentElement.scrollWidth - innerWidth,
            size: getComputedStyle(document.querySelector('#time')).fontSize,
            extras: document.querySelectorAll('#seconds, #hs circle, .calibration, .register')
              .length,
            footer: document.querySelector('footer')?.textContent.trim() ?? '',
          };
        });
        if (
          !/^\d\d:\d\d$/.test(r.text) ||
          r.over > 0 ||
          r.controls ||
          r.docOver > 0 ||
          r.extras ||
          r.footer
        )
          failures.push(`${t}: ${JSON.stringify(r)}`);
        console.log(t, JSON.stringify(r));
        if (shots) await page.screenshot({ path: `${out}/${t}.png` });
      } catch (e) {
        failures.push(`${t}: ${String(e).split('\n')[0]}`);
      }
      await ctx.close();
    }
}
await browser.close();
server.kill();
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('ok owner-polish');
