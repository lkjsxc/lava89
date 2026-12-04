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
const reactions = [2, 3, 4, 5].map((seed, i) => react(seed, mine, 120 + i * 30));
const inner = react(3, nested, 600, '⭐');
const outer = react(2, inner, 90, '🔥');
const quote = make(
  2,
  1,
  'Quoting the repost: nostr:' + bech32('note', singleAct.id),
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
const profiles = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
  make(
    seed,
    0,
    JSON.stringify({
      name:
        seed === 2
          ? 'Alice Alexandria Featherstonehaugh-Wells with a long name'
          : 'Fixture ' + seed,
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
  quote,
  contact,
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
const prefix = (lang) => (lang === 'ja' ? '最新: ' : 'Latest: ');
const expected = (event, relative, lang, dated = false) => {
  const age = Math.floor(Date.now() / 1000) - event.created_at;
  if (relative) {
    if (age < 60) return lang === 'ja' ? `${age}秒前` : `${age}s`;
    if (age < 3600)
      return lang === 'ja' ? `${Math.floor(age / 60)}分前` : `${Math.floor(age / 60)}m`;
    if (age > 30 * 86400) return full(event).slice(0, 10);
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
      { sel: 'time', title: (latest ? prefix(lang) : '') + full(event) },
      { timeout: 15000 },
    );
  assert.equal(await locator.getAttribute('title'), (latest ? prefix(lang) : '') + full(event));
  const text = await locator.textContent();
  const want = expected(event, relative, lang, dated);
  assert.equal(text, want);
  assert(
    await locator.evaluate((el) => {
      const r = el.getBoundingClientRect(),
        p = el.parentElement.getBoundingClientRect();
      return (
        el.tagName === 'TIME' &&
        r.width > 0 &&
        r.left >= p.left - 1 &&
        r.right <= p.right + 1 &&
        r.right <= innerWidth + 1 &&
        el.scrollWidth <= el.clientWidth + 1 &&
        getComputedStyle(el).flexShrink === '0'
      );
    }),
    'time stays whole inside its row',
  );
  assert.equal(await locator.locator('button,a').count(), 0);
}
let app;
try {
  relay.listen(0, '127.0.0.1');
  await once(relay, 'listening');
  const relayUrl = 'ws://127.0.0.1:' + relay.address().port;
  app = spawn(
    process.execPath,
    [
      'web/scripts/serve.ts',
      '--port=0',
      '--test-relay=' + relayUrl,
      ...(process.env.ACT_TIMES_DIST ? ['--dist=' + process.env.ACT_TIMES_DIST] : []),
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const base = String((await once(app.stdout, 'data'))[0]).trim();
  if (shots) await mkdir(shots, { recursive: true });
  for (const [engine, launcher] of [
    ['chromium', chromium],
    ['webkit', webkit],
  ]) {
    if (before && engine !== 'chromium') continue;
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
      ]) {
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
              r
                .request()
                .url()
                .startsWith(base + '/')
                ? r.continue()
                : r.fulfill({ status: 204, body: '' }),
            );
            await context.routeWebSocket('**/*', (s) =>
              s.url() === relayUrl || s.url() === relayUrl + '/' ? s.connectToServer() : s.close(),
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
            await page.locator('.view[data-kind="account"]:visible [data-f="extension"]').click();
            await page.locator('.acct:not(.out)').waitFor({ timeout: 30000 });
            const tab = async (kind) => {
              await page.locator(`.tab[data-view^="${kind}"]`).first().click();
              return page.locator(`.view[data-kind="${kind}"]:visible`);
            };
            const shot = async (name, el) => {
              if (shots && engine === 'chromium')
                await el.screenshot({ path: `${shots}/${tag}-${name}.png` });
            };
            const home = await tab('home');
            const row = (e) => home.locator(`article[data-note="${e.id}"]`).first();
            for (const [name, note, act, latest] of [
              ['single', single, singleAct, false],
              ['group', group, groupActs[0], true],
            ]) {
              const el = row(note);
              await el.locator('.rline').waitFor({ timeout: 30000 });
              if (!before) {
                await checkTime(el.locator('.rline > time'), act, {
                  relative,
                  lang,
                  latest,
                  dated: true,
                });
                await checkTime(el.locator('.nhead time').first(), note, { relative, lang });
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
            const news = await tab('notifications');
            const notice = news
              .locator('.notif[data-type="reaction"]')
              .filter({ has: page.locator(`[data-note="${mine.id}"]`) })
              .first();
            await notice.waitFor({ timeout: 30000 });
            if (!before)
              await checkTime(notice.locator('.nfaces > time'), reactions[0], {
                relative,
                lang,
                latest: true,
              });
            await shot('notification', notice);
            const activity = await tab('activity');
            const act = activity.locator(`.actrow[data-note="${mine.id}"]`).first();
            await act.waitFor({ timeout: 45000 });
            if (!before)
              await checkTime(act.locator('.actwho time'), reactions[0], {
                relative,
                lang,
                latest: true,
              });
            await shot('activity', act);
            await page.goto(base + '/p/' + bech32('npub', pub(2)));
            const profile = page.locator('.view[data-kind="profile"]:visible');
            await profile
              .locator('.pkind')
              .filter({ hasText: lang === 'ja' ? 'リアクション' : 'Reactions' })
              .click();
            const chain = profile.locator(`article[data-note="${nested.id}"]`).first();
            await chain.locator('.act-context').waitFor({ timeout: 30000 });
            if (!before) {
              await checkTime(chain.locator('.act-context > time'), outer, { relative, lang });
              await checkTime(chain.locator('.nhead time').first(), nested, { relative, lang });
            }
            await shot('reaction', chain);
            if (!before && relative) {
              const time = chain.locator('.act-context > time');
              const post = chain.locator('.nhead time').first();
              const was = await time.textContent();
              const postWas = await post.textContent();
              // Move the page clock 61 seconds without replacing rows; real page tick updates the time.
              await page.evaluate(() => {
                const original = Date.now;
                Date.now = () => original() + 61000;
              });
              await page.waitForFunction(
                (was) =>
                  document.querySelector(
                    '.view[data-kind="profile"]:not([hidden]) .act-context > time',
                  )?.textContent !== was,
                was,
                { timeout: 5000 },
              );
              assert.notEqual(await time.textContent(), was);
              assert.equal(await post.textContent(), postWas);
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
