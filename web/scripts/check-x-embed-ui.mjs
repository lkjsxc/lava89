// External post cards (owner, 2026-12-03; YouTube, owner Post 346460): x.com, twitter.com and YouTube links draw as
// provider cards, every state intentional.
// Mock-engine build at 390 and 1440 px, light and dark; Home, an opened thread and Notifications. Each state must stay
// inside its note (no sideways scroll, never wider than 560px), leave the note's action row below and in view, and open
// the source on a tap, a click, or Enter on the focused source link.
// node scripts/check-x-embed-ui.mjs [--out=DIR] [--shots]   (build first: node scripts/build.ts; LAVA89_CHROME names Chrome)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const here = new URL('..', import.meta.url).pathname;
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const out = arg('out') ?? `${here}../tmp/x-embed-ui`;
const shots = process.argv.includes('--shots');
const chrome =
  process.env.LAVA89_CHROME ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`;
mkdirSync(out, { recursive: true });
const failures = [];
const layout = (tab) => JSON.stringify({ type: 'pane', id: 'shots', tabs: [tab], active: tab });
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
// Mock note text -> the state its card must show, and the exact source address.
const CASES = [
  ['Same post, other address.', 'ready', 'https://twitter.com/aoi/status/123'],
  ['Text only.', 'partial', 'https://x.com/aoi/status/124'],
  ['Still loading.', 'loading', 'https://twitter.com/aoi/status/125'],
  ['Gone.', 'unavailable', 'https://x.com/aoi/status/126'],
  ['Limited.', 'restricted', 'https://twitter.com/aoi/status/127'],
  ['A post.', 'ready', 'https://x.com/aoi/status/123'],
  // YouTube: the card opens the canonical video page, a start time and a Short's own address kept.
  ['A video.', 'ready', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
  ['朝の動画、1分30秒から。', 'ready', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s'],
  ['A Short.', 'ready', 'https://www.youtube.com/shorts/aqz-KE-bpKQ'],
  ['A video, loading.', 'loading', 'https://www.youtube.com/watch?v=loading0000'],
  ['ニコニコの動画。', 'ready', 'https://www.nicovideo.jp/watch/sm9'],
  ['A film.', 'ready', 'https://vimeo.com/76979871'],
  ['From Bluesky.', 'ready', 'https://bsky.app/profile/aoi.example/post/3kk'],
  ['A removed video.', 'unavailable', 'https://www.youtube.com/watch?v=xxxxxxxxxxx'],
];
const X_FRAME = `<body style="margin:0;background:#789">X's post<script>parent.postMessage({'twttr.embed':
{method:'twttr.private.resize',params:[{width:300,height:355}]}},'*');
parent.postMessage({'twttr.embed':{method:'twttr.private.rendered',params:[{}]}},'*')</script>`;
const open = async (w, h, theme, tab, lang, settings = {}) => {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    colorScheme: theme,
    hasTouch: w < 600,
    locale: lang,
  });
  await ctx.route('**/*', (r) =>
    r.request().url().startsWith(base) ? r.continue() : r.fulfill({ status: 200, body: '' }),
  );
  // X's frame, as far as the card knows it: a page that reports its height the way X's does.
  const framed = [];
  await ctx.route('https://platform.twitter.com/**', (r) => {
    framed.push(r.request().url());
    return r.fulfill({ contentType: 'text/html', body: X_FRAME });
  });
  await ctx.routeWebSocket('**/*', (x) => x.close());
  await ctx.addInitScript(
    ([l, s]) => {
      localStorage.setItem('lkjstr:mock', '{"live":false}');
      localStorage.setItem('lkjstr:layout:main', l);
      localStorage.setItem('lkjstr:settings', s);
    },
    [layout(tab), JSON.stringify(settings)],
  );
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  await page.goto(base);
  return { ctx, page, framed };
};
const noteOf = (page, text) =>
  page
    .locator('.view:visible .note')
    .filter({ hasText: text })
    .filter({ has: page.locator('.xpost') })
    .first();

/** Geometry and structure of one note's card. */
const measure = (note) =>
  note.evaluate((el) => {
    const card = el.querySelector('.xpost');
    const box = card.getBoundingClientRect();
    const nrow = el.querySelector('.nmain').getBoundingClientRect();
    const acts = el.querySelector('.acts')?.getBoundingClientRect();
    const view = el.closest('.view');
    const srcs = [...card.querySelectorAll('.xsrc')];
    const scrollers = [...card.querySelectorAll('*')].filter(
      (n) => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX === 'visible',
    );
    const frame = card.querySelector('.xmedia')?.getBoundingClientRect();
    return {
      state: card.dataset.state,
      video: card.classList.contains('xvideo'),
      first: card.firstElementChild?.classList[0] ?? '',
      ratio: frame ? frame.width / frame.height : 0,
      width: box.width,
      inside: box.left >= nrow.left - 1 && box.right <= nrow.right + 1,
      actsBelow: acts ? acts.top >= box.bottom - 1 : false,
      actsInView: acts ? acts.right <= innerWidth + 1 && acts.left >= -1 : false,
      overflow: Math.max(
        document.documentElement.scrollWidth - innerWidth,
        view ? view.scrollWidth - view.clientWidth : 0,
      ),
      sources: srcs.map((a) => ({ href: a.href, rel: a.rel, target: a.target })),
      label: srcs[0]?.getAttribute('aria-label') ?? '',
      text: card.querySelector('.xtext')?.textContent ?? '',
      links: [...card.querySelectorAll('.xtext a')].map((a) => a.getAttribute('href')),
      images: card.querySelectorAll('.xpic').length,
      plays: card.querySelectorAll('.xplay').length,
      quote: Boolean(card.querySelector('.xquote')),
      nestedQuote: card.querySelectorAll('.xquote .xquote').length,
      nestedAnchors: card.querySelectorAll('a a').length,
      face: Boolean(card.querySelector('img.xface')),
      who: card.querySelector('.xname')?.textContent ?? '',
      time: card.querySelector('.xtime')?.textContent ?? '',
      away: card.querySelector('.xaway')?.textContent ?? '',
      gone: card.querySelector('.xgone')?.textContent ?? '',
      stray: scrollers.length,
    };
  });

const popupUrl = async (page, act) => {
  const wait = page.waitForEvent('popup', { timeout: 4000 }).catch(() => null);
  await act();
  const pop = await wait;
  const url = pop ? pop.url() : '';
  await pop?.close().catch(() => {});
  return url;
};

for (const [w, h] of (process.env.SIZES ?? '390x844,1440x900')
  .split(',')
  .map((x) => x.split('x').map(Number)))
  for (const theme of ['light', 'dark']) {
    for (const lang of ['en-US', 'ja-JP']) {
      const tag = (k) => `${k}-${w}-${theme}-${lang.slice(0, 2)}`;
      const run = async (k, tab, fn, settings = { xPosts: false }) => {
        let c;
        try {
          c = await open(w, h, theme, tab, lang, settings);
          await fn(c.page, tag(k), c.framed);
        } catch (e) {
          failures.push(`${tag(k)}: ${String(e).split('\n').slice(0, 3).join(' | ')}`);
        }
        await c?.ctx.close();
      };
      const check = async (page, t, text, state, source) => {
        const note = noteOf(page, text);
        await note.scrollIntoViewIfNeeded();
        await page.waitForTimeout(150);
        const m = await measure(note);
        const bad = [];
        if (m.state !== state) bad.push(`state ${m.state}`);
        if (m.overflow > 0) bad.push(`overflow ${m.overflow}`);
        if (m.width > 561) bad.push(`width ${m.width}`);
        if (!m.inside) bad.push('outside the note');
        if (!m.actsBelow || !m.actsInView) bad.push('actions moved');
        if (m.nestedAnchors) bad.push('anchor inside anchor');
        if (m.stray) bad.push(`${m.stray} nodes spill sideways`);
        if (m.sources.length !== 1) bad.push(`sources ${m.sources.length}`);
        else {
          const s = m.sources[0];
          if (s.href !== source) bad.push(`source ${s.href}`);
          if (!/noopener/.test(s.rel) || s.target !== '_blank')
            bad.push('source is not a safe new tab');
        }
        if (!m.label) bad.push('source link has no name');
        if (m.video && state === 'ready') {
          // The poster leads with its play mark; the title follows; the channel sits by the source mark.
          if (m.first !== 'xmedia' || m.images !== 1 || m.plays !== 1) bad.push('video poster');
          if (!m.text || !m.who || m.face) bad.push('video title or channel');
          if (
            text === 'A Short.'
              ? m.ratio > 0.8
              : Math.abs(m.ratio - (text === 'A film.' ? 2.4 : 16 / 9)) > 0.05
          )
            bad.push(`video frame ${m.ratio.toFixed(2)}`);
        } else if (text === 'From Bluesky.') {
          if (!m.face || m.who !== 'Aoi' || !m.time || m.images !== 1 || m.plays) bad.push('post');
          if (!m.links.includes('https://bsky.app/hashtag/sea')) bad.push('text link');
        } else if (state === 'ready') {
          if (!m.face || m.who !== 'Aoi' || !m.time) bad.push('ready lacks author or time');
          if (m.images !== 2 || m.plays !== 1) bad.push(`media ${m.images}/${m.plays}`);
          if (!m.quote || m.nestedQuote) bad.push('quote');
          if (!m.links.includes('https://x.com/hashtag/Reading')) bad.push('text link');
        }
        if (state === 'partial' && (m.quote || m.images || !m.text || m.face || !m.who))
          bad.push('partial is text only');
        if (
          state === 'partial' &&
          (/pic\.twitter/.test(m.text) || !m.away || !m.links.some((l) => /t\.co/.test(l)))
        )
          bad.push('partial says its picture as an address');
        if ((state === 'unavailable' || state === 'restricted') && !m.gone) bad.push('no sentence');
        if (state === 'loading' && m.gone) bad.push('loading draws a verdict');
        if (bad.length) failures.push(`${t} ${state} ${source}: ${bad.join('; ')}`);
        return note;
      };
      const opens = async (page, t, note, source) => {
        const card = note.locator('.xpost');
        const pt = async (sel) => {
          if (!(await card.locator(sel).count())) return null;
          const box = await card.locator(sel).first().boundingBox();
          if (!box) return null;
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        };
        const tap = (p) => (w < 600 ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y));
        // A press on the media opens the source; a press on the card's empty corner does too.
        const media = await pt('.xmedia .xcell');
        if (media) {
          const url = await popupUrl(page, () => tap(media));
          if (url !== source) failures.push(`${t} media opened "${url}" for ${source}`);
        }
        const head = await card.boundingBox();
        const corner = { x: head.x + head.width - 10, y: head.y + head.height / 2 };
        const url = await popupUrl(page, () => tap(corner));
        if (url !== source) failures.push(`${t} card opened "${url}" for ${source}`);
        if (
          (await page.locator('.view[data-kind="thread"]:visible').count()) &&
          (await page.locator('.view:visible .note').count()) === 0
        )
          failures.push(`${t} the press opened a thread`);
        // Keyboard: the source link is a tab stop and Enter opens it.
        await card.locator('.xsrc').focus();
        const key = await popupUrl(page, () => page.keyboard.press('Enter'));
        if (key !== source) failures.push(`${t} Enter opened "${key}" for ${source}`);
      };
      await run('feed', 'home', async (page, t) => {
        await page.waitForSelector('.xpost');
        for (const [i, [text, state, source]] of CASES.entries()) {
          const note = await check(page, t, text, state, source);
          if (shots) {
            await page.mouse.move(0, 0);
            await page.waitForTimeout(300);
            await note.screenshot({ path: `${out}/${tag(`feed-${i}-${state}`)}.png` });
          }
          if (state !== 'loading' && state !== 'partial')
            await opens(page, `${t}/${state}`, note, source);
        }
        // The note's own click still opens its thread outside the card.
        const note = noteOf(page, 'Gone.');
        await note.scrollIntoViewIfNeeded();
        await note
          .locator('.nrow .nmain .text')
          .first()
          .click({ position: { x: 4, y: 4 } });
        await page.locator('.view[data-kind="thread"]:visible').waitFor();
        await page.waitForSelector(
          '.view[data-kind="thread"]:visible .xpost[data-state="unavailable"]',
        );
        const m = await measure(
          page
            .locator('.view[data-kind="thread"]:visible .note')
            .filter({ has: page.locator('.xpost') })
            .first(),
        );
        if (m.overflow > 0 || !m.inside || !m.actsBelow)
          failures.push(`${t} thread ${JSON.stringify(m)}`);
        if (shots) await page.screenshot({ path: `${out}/${tag('thread')}.png` });
      });
      // With the setting off, "Load the post from X": X is asked for nothing before the press, then for one frame under the site's own CSP.
      await run('frame', 'home', async (page, t, framed) => {
        const note = noteOf(page, 'Text only.');
        await note.scrollIntoViewIfNeeded();
        await page.waitForTimeout(300);
        if (framed.length) failures.push(`${t}: X was asked before the press`);
        const pages = page.context().pages().length;
        await note.locator('.xshow').click();
        await note.locator('.xpost.xdrawn').waitFor();
        const at = new URL(framed[0]);
        const asked = `${at.pathname} ${at.searchParams.get('id')} ${at.searchParams.get('theme')} ${at.searchParams.get('lang')}`;
        if (framed.length !== 1 || asked !== `/embed/Tweet.html 124 ${theme} ${lang.slice(0, 2)}`)
          failures.push(`${t}: asked X for ${framed.join(' ')}`);
        const m = await measure(note);
        const tall = (await note.locator('.xframe').boundingBox())?.height;
        if (m.overflow > 0 || !m.inside || !m.actsBelow || tall !== 355)
          failures.push(`${t} frame ${tall} ${JSON.stringify(m)}`);
        if (
          await note.locator('.xpost > .xtext, .xpost > .xaway').filter({ visible: true }).count()
        )
          failures.push(`${t}: the words stand beside the frame`);
        if (page.context().pages().length !== pages) failures.push(`${t}: the press opened a page`);
        if (shots) await note.screenshot({ path: `${out}/${tag('frame')}.png` });
      });
      // By default the post is there without a press, and nothing around it moves as it arrives.
      await run(
        'auto',
        'home',
        async (page, t, framed) => {
          const note = noteOf(page, 'Text only.');
          await note.waitFor({ state: 'attached' });
          const at = () =>
            note.evaluate((el) => {
              const next = (el.closest('[data-key]') ?? el).nextElementSibling;
              return [el, next].map((n) => Math.round(n.getBoundingClientRect().top)).join();
            });
          await note.evaluate((el) => el.scrollIntoView({ block: 'start' }));
          const before = await at();
          await note.locator('.xpost.xdrawn').waitFor();
          const after = await at();
          if (before !== after) failures.push(`${t}: rows moved from ${before} to ${after}`);
          if (framed.length !== 1) failures.push(`${t}: asked X ${framed.length} times`);
          if (await note.locator('.xshow, .xtext').filter({ visible: true }).count())
            failures.push(`${t}: the words or the button stand beside the post`);
          const m = await measure(note);
          if (m.overflow > 0 || !m.inside || !m.actsBelow)
            failures.push(`${t} ${JSON.stringify(m)}`);
          if (shots) await note.screenshot({ path: `${out}/${tag('auto')}.png` });
        },
        {},
      );
      await run('notifications', 'notifications', async (page, t) => {
        await page.waitForSelector('.notif');
        const n = await page.locator('.view:visible .xpost').count();
        if (n === 0) return void failures.push(`${t}: no post card among the notifications`);
        for (const card of await page.locator('.view:visible .xpost').all()) {
          await card.scrollIntoViewIfNeeded();
          const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
          if (over > 0) failures.push(`${t} overflow ${over}`);
        }
        if (shots) await page.screenshot({ path: `${out}/${tag('notifications')}.png` });
      });
    }
  }
await browser.close();
server.kill();
if (failures.length) {
  console.error(`check-x-embed-ui: ${failures.length} failure(s)\n${failures.join('\n')}`);
  process.exit(1);
}
console.log('ok x-embed-ui');
