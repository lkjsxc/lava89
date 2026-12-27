// Real Worker: disposable signed events, owned loopback relay, fresh browser contexts.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium, webkit } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { matchesActFilter } from '../../scripts/engine-acts-relay.mjs';
import { bech32, installExtension } from './smoke-visitors.mjs';

const now = Math.floor(Date.now() / 1000);
const before = process.env.ACT_TIMES_BEFORE === '1';
const shots = process.env.ACT_TIMES_SHOTS;
const pub = (seed) => Buffer.from(schnorr.getPublicKey(Buffer.alloc(32, seed))).toString('hex');
function make(seed, kind, content, tags, age) {
  const pubkey = pub(seed),
    created_at = now - age;
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  return {
    id,
    pubkey,
    created_at,
    kind,
    tags,
    content,
    sig: Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), Buffer.alloc(32, seed))).toString('hex'),
  };
}
const old = 3 * 365 * 86400;
const single = make(7, 1, 'Single repost of a three-year-old note', [], old);
const group = make(7, 1, 'Four reposts of another old note', [], old + 86400);
const mine = make(1, 1, 'My old note, with grouped reactions', [], old + 2 * 86400);
const nested = make(8, 1, 'Original note of the reaction chain', [], old + 3 * 86400);
const repost = (seed, note, age) =>
  make(
    seed,
    6,
    JSON.stringify(note),
    [
      ['e', note.id],
      ['p', note.pubkey],
    ],
    age,
  );
const react = (seed, note, age, emoji = '+') =>
  make(
    seed,
    7,
    emoji,
    [
      ['e', note.id],
      ['p', note.pubkey],
      ['k', String(note.kind)],
    ],
    age,
  );
const singleAct = repost(2, single, 300);
const groupActs = [2, 3, 4, 5].map((seed, i) => repost(seed, group, 420 + i * 120));
// Seed 2 reposted last but seed 4 has the smallest pubkey: the line names the latest reposter (owner Post 256809).
const latestGroup = groupActs.reduce((a, b) => (b.created_at > a.created_at ? b : a));
const reactions = [2, 3, 4, 5].map((seed, i) => react(seed, mine, 120 + i * 30));
const inner = react(3, nested, 600, '⭐');
const outer = react(2, inner, 90, '🔥');
const olderNote = make(8, 1, 'Terminal note of an older act', [], old + 4 * 86400);
const olderInner = react(3, olderNote, 3 * 86400, '⭐');
const olderOuter = react(2, olderInner, 2 * 86400, '🔥');
const quote = make(
  2,
  1,
  `Quoting the repost: nostr:${bech32('note', singleAct.id)}`,
  [['q', singleAct.id]],
  60,
);
const contact = make(
  1,
  3,
  '',
  [2, 3, 4, 5, 6].map((seed) => ['p', pub(seed)]),
  1,
);
const neighbors = [
  make(6, 1, 'Newer than the repost moment', [], 240),
  make(6, 1, 'Older than the repost moment', [], 360),
  make(6, 1, 'Newer than the original moment', [], old - 60),
  make(6, 1, 'Older than the original moment', [], old + 60),
];
const contacts = [2, 3, 4, 5, 7].map((seed) => make(seed, 3, '', [['p', pub(6)]], 10));
const actorName = (seed) =>
  seed === 2
    ? 'Alice Alexandria Featherstonehaugh-Wells with a long name'
    : seed === 3
      ? 'Bartholomew Maximilian Featherstonehaugh-Wells'
      : `Fixture ${seed}`;
const nameOf = (event) =>
  actorName([1, 2, 3, 4, 5, 6, 7, 8].find((seed) => pub(seed) === event.pubkey));
const profiles = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
  make(
    seed,
    0,
    JSON.stringify({
      name: actorName(seed),
    }),
    [],
    1,
  ),
);
const catalog = [
  single,
  group,
  mine,
  nested,
  singleAct,
  ...groupActs,
  ...reactions,
  inner,
  outer,
  olderNote,
  olderInner,
  olderOuter,
  quote,
  contact,
  ...contacts,
  ...neighbors,
  ...profiles,
].sort((a, b) => b.created_at - a.created_at);
const relay = createServer((_, res) => res.end(JSON.stringify({ limitation: { max_limit: 200 } })));
const ws = new WebSocketServer({ server: relay });
let publications = 0;
ws.on('connection', (socket) =>
  socket.on('message', (raw) => {
    const [kind, id, ...filters] = JSON.parse(String(raw));
    if (kind === 'EVENT') {
      publications++;
      socket.send(JSON.stringify(['OK', id.id, false, 'read-only fixture']));
      return;
    }
    if (kind !== 'REQ') return;
    const sent = new Set();
    for (const f of filters)
      for (const e of catalog.filter((e) => matchesActFilter(e, f)).slice(0, f.limit ?? 200)) {
        if (sent.has(e.id)) continue;
        sent.add(e.id);
        socket.send(JSON.stringify(['EVENT', id, e]));
      }
    socket.send(JSON.stringify(['EOSE', id]));
  }),
);
const full = (e) =>
  new Date(e.created_at * 1000).toISOString().replace(/-/g, '/').replace('T', ' ').slice(0, 19);
const tooltip = (event, lang, latest) =>
  latest
    ? lang === 'ja'
      ? `最新: ${nameOf(event)}、${full(event)}`
      : `Latest: ${nameOf(event)}, ${full(event)}`
    : full(event);
const expected = (event, relative, lang, dated = false) => {
  const age = Math.floor(Date.now() / 1000) - event.created_at;
  if (relative) {
    if (age < 60) return lang === 'ja' ? `${age}秒前` : `${age}s`;
    if (age < 3600)
      return lang === 'ja' ? `${Math.floor(age / 60)}分前` : `${Math.floor(age / 60)}m`;
    if (age < 86400)
      return lang === 'ja' ? `${Math.floor(age / 3600)}時間前` : `${Math.floor(age / 3600)}h`;
    if (age < 30 * 86400)
      return lang === 'ja' ? `${Math.floor(age / 86400)}日前` : `${Math.floor(age / 86400)}d`;
    return full(event).slice(0, 10);
  }
  return dated ||
    full(event).slice(0, 10) === new Date().toISOString().replace(/-/g, '/').slice(0, 10)
    ? full(event).slice(11, 16)
    : full(event).slice(0, 16);
};
async function checkTime(locator, event, { relative, lang, latest = false, dated = false }) {
  await locator.waitFor({ timeout: 25000 });
  await locator
    .page()
    .waitForFunction(
      ({ sel, title }) => Array.from(document.querySelectorAll(sel)).some((n) => n.title === title),
      { sel: 'time', title: tooltip(event, lang, latest) },
      { timeout: 15000 },
    );
  assert.equal(await locator.getAttribute('title'), tooltip(event, lang, latest));
  const text = await locator.textContent();
  const want = expected(event, relative, lang, dated);
  assert(
    text === want ||
      (relative &&
        /(?:m|分前)$/.test(want) &&
        Math.abs(parseInt(text, 10) - parseInt(want, 10)) === 1),
    `time ${text} != ${want}`,
  );
  // Notification rows can be replaced as metadata and counts settle. Verify the resulting geometry,
  // not an intermediate layout during the replacement.
  const geometry = () =>
    locator.evaluate((el) => {
      const r = el.getBoundingClientRect(),
        box = el.closest('.tmoment') ?? el,
        p = box.parentElement.getBoundingClientRect();
      const ok =
        el.tagName === 'TIME' &&
        r.width > 0 &&
        r.left >= p.left - 1 &&
        r.right <= p.right + 1 &&
        r.right <= innerWidth + 1 &&
        box.scrollWidth <= box.clientWidth + 1 &&
        getComputedStyle(box).flexShrink === '0';
      return {
        ok,
        rect: r.toJSON(),
        parent: p.toJSON(),
        button: box.getBoundingClientRect().toJSON(),
        scroll: box.scrollWidth,
        client: box.clientWidth,
        shrink: getComputedStyle(box).flexShrink,
        text: el.textContent,
      };
    });
  let shape = await geometry();
  for (let i = 0; !shape.ok && i < 20; i++) {
    await locator.page().waitForTimeout(100);
    shape = await geometry();
  }
  assert(shape.ok, `time stays whole inside its row: ${JSON.stringify(shape)}`);
  assert.equal(
    await locator.evaluate((el) => el.parentElement.matches('button.tmoment')),
    true,
    'exact time is a moment button',
  );
}
async function lineFits(row, nameSel, phraseSel) {
  const result = await row.evaluate(
    (el, [nameSel, phraseSel]) => {
      const box = el.getBoundingClientRect();
      const name = el.querySelector(nameSel);
      const r = name?.getBoundingClientRect();
      const phrases = [...el.querySelectorAll(phraseSel)].filter(
        (n) => n.getBoundingClientRect().width > 0,
      );
      const tm = el.querySelector('.tmoment').getBoundingClientRect();
      const controls = el.querySelector('.actx').getBoundingClientRect();
      const target = el.querySelector('.act-phrase + .act-chip')?.getBoundingClientRect();
      const timeText = el.querySelector('.tmoment > time').getBoundingClientRect();
      const before = (n, following) =>
        !following || n.bottom <= following.top + 1 || n.right <= following.left + 1;
      const contained = (n) => {
        const p = n.getBoundingClientRect();
        return p.left >= box.left - 1 && p.right <= box.right + 1 && p.right <= innerWidth + 1;
      };
      return {
        ok:
          r &&
          r.width >= Math.min(name.scrollWidth, parseFloat(getComputedStyle(name).fontSize) * 2) &&
          contained(name) &&
          phrases.every(
            (n) =>
              contained(n) &&
              n.scrollWidth <= n.clientWidth + 1 &&
              before(n.getBoundingClientRect(), target) &&
              before(n.getBoundingClientRect(), timeText),
          ) &&
          (tm.right <= controls.left + 1 || tm.bottom <= controls.top + 1) &&
          controls.right <= box.right + 1,
        box: box.toJSON(),
        name: r?.toJSON(),
        nameScroll: name?.scrollWidth,
        phrases: phrases.map((n) => ({
          text: n.textContent,
          rect: n.getBoundingClientRect().toJSON(),
          scroll: n.scrollWidth,
          client: n.clientWidth,
        })),
        tm: tm.toJSON(),
        target: target?.toJSON(),
        controls: controls.toJSON(),
      };
    },
    [nameSel, phraseSel],
  );
  assert(
    result.ok,
    `name and complete phrase fit before time and controls: ${JSON.stringify(result)}`,
  );
}
async function checkMoment(page, event, lang, anchor, newer, older) {
  const tab = page.locator('.tab.active[data-view^="their-home"]');
  const view = page.locator('.view[data-kind="their-home"]:visible');
  const title = nameOf(event) + (lang === 'ja' ? '・' : ' ') + full(event).slice(0, 16);
  await view.locator('.moment .mtime').waitFor({ timeout: 30000 });
  await page.waitForFunction(
    (title) => [...document.querySelectorAll('.tab.active')].some((t) => t.title === title),
    title,
    { timeout: 20000 },
  );
  assert.equal(await tab.getAttribute('title'), title);
  assert.equal(await view.locator('.moment .mtime').getAttribute('title'), full(event));
  if (anchor) {
    for (const e of [anchor, newer, older])
      await view.locator(`article[data-note="${e.id}"]`).first().waitFor({ timeout: 30000 });
    const sides = await view.evaluate(
      (el, ids) => {
        const line = el.querySelector('.moment');
        const rows = ids.map((id) =>
          line.parentElement.querySelector(`article[data-note="${id}"]`),
        );
        return [
          line.compareDocumentPosition(rows[0]) & 4,
          rows[1].compareDocumentPosition(line) & 4,
          line.compareDocumentPosition(rows[2]) & 4,
        ];
      },
      [anchor.id, newer.id, older.id],
    );
    assert.deepEqual(sides, [4, 4, 4]);
  }
}
async function closeMoment(page) {
  const front = '.tab.active[data-view^="their-home"]';
  await page // a phone closes the tab in front at the bar's end
    .locator(`${front} > .x, .pane:has(${front}) > .strip > .edge-x`)
    .filter({ visible: true })
    .click();
  await page.locator('.tab[data-view^="their-home"]').waitFor({ state: 'detached' });
}
let app;
try {
  relay.listen(0, '127.0.0.1');
  await once(relay, 'listening');
  const relayUrl = `ws://127.0.0.1:${relay.address().port}`;
  app = spawn(
    process.execPath,
    [
      'web/scripts/serve.ts',
      '--port=0',
      `--test-relay=${relayUrl}`,
      ...(process.env.ACT_TIMES_DIST ? [`--dist=${process.env.ACT_TIMES_DIST}`] : []),
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const base = String((await once(app.stdout, 'data'))[0]).trim();
  if (shots) await mkdir(shots, { recursive: true });
  for (const [engine, launcher] of [
    ['chromium', chromium],
    ['webkit', webkit],
  ]) {
    if (
      (before && engine !== 'chromium') ||
      (process.env.ACT_TIMES_ENGINE && engine !== process.env.ACT_TIMES_ENGINE)
    )
      continue;
    const browser = await launcher.launch(
      engine === 'chromium'
        ? {
            args: ['--no-sandbox'],
            ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
          }
        : {},
    );
    try {
      for (const [width, theme, lang] of [
        [1440, 'light', 'en'],
        [390, 'dark', 'ja'],
        [390, 'light', 'en'],
      ]) {
        if (process.env.ACT_TIMES_WIDTH && width !== Number(process.env.ACT_TIMES_WIDTH)) continue;
        for (const relative of [true, false]) {
          const tag = `${before ? 'before' : 'after'}-${engine}-${width}-${theme}-${relative ? 'relative' : 'absolute'}`;
          const context = await browser.newContext({
            viewport: { width, height: 900 },
            colorScheme: theme,
            locale: lang === 'ja' ? 'ja-JP' : 'en-US',
            timezoneId: 'UTC',
            serviceWorkers: 'block',
            hasTouch: width === 390,
          });
          try {
            await context.route('**/*', (r) =>
              r.request().url().startsWith(`${base}/`)
                ? r.continue()
                : r.fulfill({ status: 204, body: '' }),
            );
            await context.routeWebSocket('**/*', (s) =>
              s.url() === relayUrl || s.url() === `${relayUrl}/` ? s.connectToServer() : s.close(),
            );
            const errors = [];
            await installExtension(context, relayUrl, pub(1), errors);
            await context.addInitScript(
              ({ theme, lang, relative }) => {
                if (location.protocol !== 'http:') return;
                const put = (k, v) => {
                  if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(v));
                };
                put('lkjstr:settings', {
                  theme,
                  language: lang,
                  relativeTime: relative,
                  relaySync: false,
                });
                put('lkjstr:migration', 'owner-audit-1');
                const tabs = ['home', 'notifications', 'activity'];
                put('lkjstr:layout:main', { type: 'pane', id: 'main', tabs, active: 'home' });
                put('lkjstr:layout:guest', {
                  type: 'pane',
                  id: 'g',
                  tabs: ['global'],
                  active: 'global',
                });
              },
              { theme, lang, relative },
            );
            const page = await context.newPage();
            page.setDefaultTimeout(25000);
            await page.goto(base);
            await page.locator('.acct.out').click();
            await page.locator('.view[data-kind="login"]:visible [data-f="extension"]').click();
            await page.locator('.acct:not(.out)').waitFor({ timeout: 30000 });
            const tab = async (kind) => {
              await page.locator(`.tab[data-view^="${kind}"]`).first().click();
              return page.locator(`.view[data-kind="${kind}"]:visible`);
            };
            const shot = async (name, el) => {
              if (!shots || engine !== 'chromium') return;
              for (let attempt = 0; attempt < 4; attempt++) {
                try {
                  await el.screenshot({ path: `${shots}/${tag}-${name}.png` });
                  return;
                } catch (error) {
                  if (attempt === 3) throw error;
                  await page.waitForTimeout(200);
                }
              }
            };
            const home = await tab('home');
            const row = (e) => home.locator(`article[data-note="${e.id}"]`).first();
            for (const [name, note, act, latest] of [
              ['single', single, singleAct, false],
              ['group', group, latestGroup, false],
            ]) {
              const el = row(note);
              await el.locator('.rline').waitFor({ timeout: 30000 });
              if (!before) {
                await checkTime(el.locator('.rline > .tmoment > time'), act, {
                  relative,
                  lang,
                  latest,
                  dated: true,
                });
                await checkTime(el.locator('.nhead time').first(), note, { relative, lang });
              }
              if (!before) {
                assert.equal(
                  (await el.locator('.rline .rwho .name').innerText()).trim(),
                  nameOf(act),
                );
                await lineFits(el.locator('.rline'), '.rwho .name', '.rdid');
              }
              await shot(name, el);
            }
            const quoteRow = row(quote);
            const card = quoteRow.locator(`[data-context-id="${singleAct.id}"]`).first();
            await card.waitFor({ timeout: 30000 });
            if (!before)
              await checkTime(card.locator('.minihead time').first(), singleAct, {
                relative,
                lang,
              });
            await shot('quote', quoteRow);
            if (!before) {
              const source = row(single);
              const actionButton = source.locator('.rline > .tmoment');
              await actionButton.click();
              await checkMoment(page, singleAct, lang, single, neighbors[0], neighbors[1]);
              await shot('moment-action', page.locator('.view[data-kind="their-home"]:visible'));
              await closeMoment(page);
              await source.locator('.nhead > .tmoment').click();
              await checkMoment(page, single, lang);
              await closeMoment(page);
              for (const key of ['Enter', 'Space']) {
                await actionButton.focus();
                await actionButton.press(key);
                await checkMoment(page, singleAct, lang);
                await closeMoment(page);
              }
              await actionButton.click({ button: 'middle' });
              const background = page.locator('.tab[data-view^="their-home"]');
              await background.waitFor();
              assert.equal(
                await background.evaluate((el) => el.classList.contains('active')),
                false,
              );
              await background.click();
              await checkMoment(page, singleAct, lang);
              await closeMoment(page);
              await row(group).locator('.rline > .tmoment').click();
              await checkMoment(page, latestGroup, lang);
              await closeMoment(page);
            }
            const news = await tab('notifications');
            const notice = news
              .locator('.notif[data-type="reaction"]')
              .filter({ has: page.locator(`[data-note="${mine.id}"]`) })
              .first();
            await notice.waitFor({ timeout: 30000 });
            if (!before)
              await checkTime(notice.locator('.nfaces > .tmoment > time'), reactions[0], {
                relative,
                lang,
                latest: true,
              });
            await shot('notification', notice);
            if (!before) {
              await notice.locator('.nfaces > .tmoment').click();
              await checkMoment(page, reactions[0], lang);
              await closeMoment(page);
            }
            const activity = await tab('activity');
            const act = activity.locator(`.actrow[data-note="${mine.id}"]`).first();
            await act.waitFor({ timeout: 45000 });
            if (!before)
              await checkTime(act.locator('.nfaces time'), reactions[0], {
                relative,
                lang,
                latest: true,
              });
            await shot('activity', act);
            if (!before) {
              await act.locator('.nfaces > .tmoment').click();
              await checkMoment(page, reactions[0], lang);
              await closeMoment(page);
            }
            await page.goto(`${base}/p/${bech32('npub', pub(2))}`);
            const profile = page.locator('.view[data-kind="profile"]:visible');
            await profile
              .locator('.pkind')
              .filter({ hasText: lang === 'ja' ? 'リアクション' : 'Reactions' })
              .click();
            const chain = profile.locator(`article[data-note="${nested.id}"]`).first();
            await chain.locator('.act-context').waitFor({ timeout: 30000 });
            if (!before) {
              await checkTime(chain.locator('.act-context > .tmoment > time'), outer, {
                relative,
                lang,
              });
              await checkTime(chain.locator('.nhead time').first(), nested, { relative, lang });
            }
            if (!before)
              await lineFits(
                chain.locator('.act-context'),
                '.act-phrase .name',
                '.act-phrase > span',
              );
            await shot('reaction', chain);
            if (!before) {
              const oldRow = profile.locator(`article[data-note="${olderNote.id}"]`).first();
              await checkTime(oldRow.locator('.act-context > .tmoment > time'), olderOuter, {
                relative,
                lang,
              });
              await lineFits(
                oldRow.locator('.act-context'),
                '.act-phrase .name',
                '.act-phrase > span',
              );
              await shot('reaction-old', oldRow);
            }
            if (!before && relative) {
              const time = chain.locator('.act-context > .tmoment > time');
              const post = chain.locator('.nhead time').first();
              const was = await time.textContent();
              const postWas = await post.textContent();
              // Move the page clock 61 seconds without replacing rows; real page tick updates the time.
              await page.evaluate(() => {
                const original = Date.now;
                Date.now = () => original() + 61000;
                globalThis.__restoreActClock = () => {
                  Date.now = original;
                };
              });
              await page.waitForFunction(
                ({ was, id }) =>
                  document.querySelector(
                    `.view[data-kind="profile"]:not([hidden]) article[data-note="${id}"] .act-context > .tmoment > time`,
                  )?.textContent !== was,
                { was, id: nested.id },
                { timeout: 5000 },
              );
              assert.notEqual(await time.textContent(), was);
              assert.equal(await post.textContent(), postWas);
              await page.evaluate(() => globalThis.__restoreActClock());
            }
            if (!before) {
              await tab('home');
              await row(single)
                .locator('.rline > .tmoment')
                .click({ modifiers: ['Shift'] });
              await checkMoment(page, singleAct, lang);
              assert.equal(await page.locator('.pane').count(), 2);
            }
            assert.deepEqual(errors, []);
            console.log('ok', tag);
          } finally {
            await context.close();
          }
        }
      }
    } finally {
      await browser.close();
    }
  }
  assert.equal(publications, 0);
} finally {
  app?.kill();
  for (const s of ws.clients) s.terminate();
  ws.close();
  relay.close();
}
