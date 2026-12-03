// Fresh loopback relay and disposable signer. Two pages share one Worker.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { applyOps } from '../src/engine/ops.ts';
import { postFixture } from './smoke-post-latency-fixture.mjs';

const dist = resolve(process.env.LKJSTR_SMOKE_DIST ?? 'dist');
const worker = (await readdir(dist)).find((name) => /^engine-shared-[\da-f]+\.js$/.test(name));
assert.ok(worker, 'packaged Worker');
const fixture = await postFixture(dist, {
  supported_nips: [1],
  limitation: { max_filters: 8, max_subscriptions: 4, max_limit: 200 },
});
const baseline = process.env.LAVA89_SHARE_BASELINE === '1';
const until = async (predicate, message) => {
  for (let i = 0; i < 400; i++) {
    if (await predicate()) return;
    await sleep(25);
  }
  assert.fail(message);
};
const tag = (tag) => ({ source: 'hashtag', tag });

async function pagePort(context) {
  const page = await context.newPage();
  await page.goto(`${fixture.base}/LICENSE.txt`);
  await page.evaluate(async (worker) => {
    const port = new SharedWorker(`/${worker}`, { type: 'module' }).port;
    const send = (message) => port.postMessage(message);
    const visible = new Set();
    window.inbox = [];
    const hint = () =>
      send({
        t: 'hint',
        hint: {
          visibleSubs: [...visible],
          focusedSub: [...visible][0],
          pageHidden: false,
          idle: false,
          saveData: false,
        },
      });
    window.openRead = (sub, query) => {
      visible.add(sub);
      send({ t: 'open', sub, query });
      send({ t: 'window', sub, anchor: 'top', before: 0, after: 20, liveAbove: true });
      hint();
    };
    window.hideRead = (sub) => {
      visible.delete(sub);
      hint();
    };
    window.closeRead = (sub) => {
      visible.delete(sub);
      send({ t: 'close', sub });
      hint();
    };
    window.configure = (url) =>
      send({ t: 'relays', relays: [{ url, read: true, write: false, search: false }] });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Worker readiness timed out')), 10000);
      port.onmessage = ({ data }) => {
        window.inbox.push(data);
        if (data.t === 'ready') {
          clearTimeout(timer);
          resolve();
        }
      };
      port.start();
    });
  }, worker);
  return page;
}
async function rows(page, sub) {
  let result = [];
  for (const data of await page.evaluate(() => window.inbox)) {
    if (data.sub !== sub) continue;
    if (data.t === 'rows') result = data.rows;
    if (data.t === 'patch') result = applyOps(result, data.ops);
  }
  return result.map((row) => row.id ?? row.event?.id).filter(Boolean);
}
async function open(page, sub, query) {
  await page.evaluate(([sub, query]) => window.openRead(sub, query), [sub, query]);
}
async function close(page, sub) {
  await page.evaluate((sub) => window.closeRead(sub), sub);
}

async function scenario(browser, mode) {
  const context = await browser.newContext();
  const overlap = mode.startsWith('overlap');
  const rejoin = mode.endsWith('rejoin');
  const now = Math.floor(Date.now() / 1000) - 5;
  const sign = (tags, content, at = now) =>
    fixture.sign({
      pubkey: fixture.pubkey,
      kind: 1,
      created_at: at,
      tags: tags.map((t) => ['t', t]),
      content: `${mode} ${content} ${'x'.repeat(1024)}`,
    });
  const [alpha, beta, both, live] = await Promise.all([
    sign(['alpha'], 'alpha'),
    sign(['beta'], 'beta'),
    sign(['alpha', 'beta'], 'both'),
    sign(['beta'], 'new', now + 2),
  ]);
  const notes = [alpha, beta, both];
  const wants = (f) =>
    f.kinds?.join(',') === '1,6,30023' &&
    !f.ids &&
    !f.authors &&
    Object.keys(f)
      .filter((k) => k.startsWith('#'))
      .every((k) => k === '#t') &&
    (f['#t']?.some((t) => t === 'alpha' || t === 'beta') || (overlap && !f['#t']));
  const matches = (e, f) =>
    (!f['#t'] || e.tags.some(([k, v]) => k === 't' && f['#t'].includes(v))) &&
    (f.since === undefined || e.created_at >= f.since) &&
    (f.until === undefined || e.created_at <= f.until);
  const active = new Map();
  const history = [];
  const offered = [];
  const seen = new Set();
  let repeatBytes = 0,
    reqBytes = 0,
    duplicate = false;
  const route = fixture.caseRoutes(`share-${mode}`, [], [], '', {
    request(ws, wire, filters) {
      offered.push(
        filters.map((f) => ({
          kinds: f.kinds,
          tags: f['#t'],
          hasIds: !!f.ids,
          hasAuthors: !!f.authors,
        })),
      );
      const relevant = filters.filter(wants);
      if (!relevant.length) return false;
      const record = { wire, ws, filters: relevant, at: Date.now(), end: null };
      reqBytes += Buffer.byteLength(JSON.stringify(['REQ', wire, ...filters]));
      // Selector identity excludes replay's since overlap but preserves tag scope.
      const keys = relevant.map((f) => JSON.stringify(f['#t'] ?? []));
      duplicate ||= [...active.values()].some((other) =>
        other.filters.some((f) => keys.includes(JSON.stringify(f['#t'] ?? []))),
      );
      active.set(wire, record);
      history.push(record);
      const answer = new Map();
      for (const f of relevant) {
        for (const e of notes
          .filter((e) => matches(e, f))
          .sort((a, b) => b.created_at - a.created_at)
          .slice(0, f.limit ?? 200))
          answer.set(e.id, e);
      }
      for (const [id, e] of answer) {
        const frame = JSON.stringify(['EVENT', wire, e]);
        if (seen.has(id)) repeatBytes += Buffer.byteLength(frame);
        seen.add(id);
        ws.send(frame);
      }
      ws.send(JSON.stringify(['EOSE', wire]));
      return true;
    },
    wire(_route, [kind, wire]) {
      if (kind === 'CLOSE' && active.has(wire)) {
        active.get(wire).end = Date.now();
        active.delete(wire);
      }
    },
  });
  try {
    await context.route('**/*', (r) =>
      [fixture.base, fixture.relay.replace('ws:', 'http:')].some((url) =>
        r
          .request()
          .url()
          .startsWith(url + '/'),
      )
        ? r.continue()
        : r.abort(),
    );
    const first = await pagePort(context),
      second = await pagePort(context);
    const other = mode === 'equal' ? tag('alpha') : overlap ? { source: 'global' } : tag('beta');
    await open(first, 'tile', tag('alpha'));
    await open(first, 'equal', tag('alpha'));
    await open(second, 'tile', other);
    await first.evaluate((url) => window.configure(url), route.readerUrl);
    const expectedFirst = [alpha.id, both.id];
    const expectedSecond =
      mode === 'equal' ? expectedFirst : overlap ? notes.map((e) => e.id) : [beta.id, both.id];
    await until(async () => {
      const [a, b, c] = await Promise.all([
        rows(first, 'tile'),
        rows(first, 'equal'),
        rows(second, 'tile'),
      ]);
      return (
        expectedFirst.every((id) => a.includes(id) && b.includes(id)) &&
        expectedSecond.every((id) => c.includes(id))
      );
    }, `${mode}: all three verified owners`).catch(async (error) => {
      const summarize = (page) =>
        page.evaluate(() =>
          window.inbox
            .map((m) => ({
              t: m.t,
              sub: m.sub,
              rows: m.rows?.length,
              state: m.state,
              connected: m.connected,
            }))
            .slice(-30),
        );
      console.error(
        JSON.stringify({
          offered,
          reqs: history.length,
          first: await summarize(first),
          second: await summarize(second),
        }),
      );
      throw error;
    });
    const initial = { reqs: history.length, repeatBytes, reqBytes };
    await first.evaluate(() => window.hideRead('tile'));
    await sleep(600);
    assert.equal(history.length, initial.reqs, 'equal owner preserves wire');
    await close(first, 'equal');
    await sleep(600);
    const retainedTag = mode === 'equal' ? 'alpha' : 'beta';
    const retained = mode === 'equal' ? await sign(['alpha'], 'new', now + 2) : live;
    let delivered = 0;
    for (const [wire, record] of active) {
      if (record.filters.some((f) => matches(retained, f))) {
        record.ws.send(JSON.stringify(['EVENT', wire, retained]));
        delivered++;
      }
    }
    assert.ok(delivered > 0, `${retainedTag} owner remains physically live`);
    await until(
      async () => (await rows(second, 'tile')).includes(retained.id),
      'surviving owner receives new signed row',
    );
    if (rejoin) {
      await open(first, 'reopened', tag('alpha'));
      await until(() => history.length > initial.reqs, 'reopened selector gets a fresh REQ');
      await until(async () => {
        const ids = await rows(first, 'reopened');
        return expectedFirst.every((id) => ids.includes(id));
      }, 'reopened owner verified rows');
      // No duplicate selector may coexist with the abandoned immutable envelope.
      assert.equal(duplicate, baseline && overlap, 'duplicate live physical selector');
      await close(first, 'reopened');
    }
    await close(first, 'tile');
    await close(second, 'tile');
    await until(() => active.size === 0, 'last owner releases every relevant wire');
    assert.equal(
      initial.reqs,
      baseline && ['related', 'rejoin'].includes(mode) ? 2 : 1,
      `${mode} initial REQ count`,
    );
    if (!baseline) assert.equal(initial.repeatBytes, 0, `${mode} no initial repeated EVENT`);
    console.log(
      JSON.stringify({
        mode,
        baseline,
        initial,
        reqs: history.length,
        repeatBytes,
        reqBytes,
        lifetimesMs: history.map((r) => r.end - r.at),
        owners: '3/3',
        live: true,
        duplicate,
      }),
    );
  } finally {
    await context.close();
  }
}
let browser;
try {
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  for (const mode of ['equal', 'overlap', 'related', 'rejoin', 'overlap-rejoin'])
    await scenario(browser, mode);
  console.log('ok relay share');
} finally {
  await browser?.close();
  await fixture.close();
}
