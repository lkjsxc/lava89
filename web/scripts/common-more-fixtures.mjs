// Isolated dates and delayed activity replies for the focused browser check.
import assert from 'node:assert/strict';
import { REPOSTER_FIXTURES } from '../src/engine/mock/fixtures-reposters.ts';
import { idOf } from '../src/engine/mock/world.ts';

const now = Date.parse('2026-12-04T03:30:00Z');
export const fixtures = [
  {
    kind: 'reactors',
    note: 1,
    limit: 10,
    door: '.reactors-toggle',
    panel: '.rpanel',
    more: '.rmore',
    loading: '.rnote',
    actor: '.ractor .name',
  },
  {
    kind: 'reposters',
    note: REPOSTER_FIXTURES.many,
    limit: 10,
    // Search draws this note under its "reposted by" line, the one place that lists them (owner Post 353056).
    door: '.repost-line',
    panel: '.repost-panel',
    more: '.repost-more',
    loading: '.repost-note',
    actor: '.rgroup.reposts .ractor .name',
  },
];

function seed({ lang, tab }) {
  localStorage.setItem('lkjstr:mock', JSON.stringify({ live: false }));
  localStorage.setItem('lkjstr:settings', JSON.stringify({ language: lang, theme: 'light' }));
  localStorage.setItem(
    'lkjstr:layout:main',
    JSON.stringify({ type: 'pane', id: 'prep', tabs: [tab], active: tab }),
  );
  localStorage.setItem(
    'lkjstr:articles',
    JSON.stringify([
      {
        id: 'ambiguous',
        identifier: 'ambiguous',
        title: 'Draft date fixture',
        summary: '',
        image: '',
        topics: '',
        body: 'A draft',
        updatedAt: Date.parse('2026-03-03T15:06:00Z'),
      },
    ]),
  );
  const watches = [];
  const closed = [];
  const workers = new Map();
  // Retain the channel only in this isolated browser context, so the check can also deliver a stale reply.
  window.activityFixture = {
    watches,
    closed,
    reply(req, payload) {
      workers
        .get(req)
        .dispatchEvent(new MessageEvent('message', { data: { t: 'activity', req, ...payload } }));
    },
  };
  window.Worker = class extends Worker {
    postMessage(message, transfer) {
      if (message.t === 'activity' && ['reactors', 'reposters'].includes(message.query.kind)) {
        watches.push(message);
        workers.set(message.req, this);
      } else if (message.t === 'activity.close' && workers.has(message.req))
        closed.push(message.req);
      else super.postMessage(message, transfer);
    }
  };
}

export async function checkPage(browser, base, width, options, run) {
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    hasTouch: width === 390,
    isMobile: width === 390,
    locale: 'en-GB',
    timezoneId: 'Asia/Tokyo',
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  try {
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    );
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await context.addInitScript(seed, options);
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error));
    await page.clock.setFixedTime(now);
    await run(page);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

export async function draftDate(browser, base, width, lang) {
  await checkPage(browser, base, width, { lang, tab: 'articles' }, async (page) => {
    await page.goto(base);
    await page
      .locator('.view[data-kind="articles"]:visible')
      .getByRole('tab', { name: lang === 'ja' ? '自分の記事' : 'Yours', exact: true })
      .click();
    const drafts = page.locator('.view[data-kind="articles"]:visible .wdrafts');
    const draft = drafts.locator('.wdraft-open');
    await draft.waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), lang);
    assert.equal(await page.evaluate(() => navigator.language), 'en-GB');
    assert.equal(
      await page.evaluate(() => new Date('2026-03-03T15:06:00Z').toLocaleDateString()),
      '04/03/2026',
    );
    const heading = lang === 'ja' ? 'この端末の下書き' : 'Drafts on this device';
    assert.equal(await drafts.locator('.wdrafts-head').innerText(), heading);
    assert.equal(await draft.locator('time').innerText(), '2026/03/04 00:06');
  });
}

export function rows(kind, ...names) {
  const members = names.map((name) => {
    const pubkey = idOf(name.charCodeAt(0));
    const author = { pubkey, npub: `npub1${pubkey.slice(0, 58)}`, name };
    const at = now - 3600_000;
    const type = kind === 'reactors' ? 'reaction' : 'repost';
    const act = {
      id: idOf(100 + name.charCodeAt(0)),
      actor: author,
      type,
      eventKind: type === 'reaction' ? 7 : 6,
      counts: { reposts: 0, reactions: 0 },
      reactions: [],
      mine: { reposted: false, own: false },
    };
    return { author, at, act };
  });
  return kind === 'reactors'
    ? [
        {
          kind,
          key: '+',
          emoji: { emoji: '+' },
          actors: members.map((m) => ({ ...m, content: '+', count: 1 })),
        },
      ]
    : members.map((m) => ({ ...m, kind, key: m.author.pubkey }));
}
