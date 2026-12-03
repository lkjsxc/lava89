// Exercise the packaged SharedWorker through its page protocol on a loopback-only origin.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { applyOps } from '../src/engine/ops.ts';
import { postFixture } from './smoke-post-latency-fixture.mjs';

const dist = resolve(process.env.LKJSTR_SMOKE_DIST ?? 'dist');
const worker = (await readdir(dist)).find((name) => /^engine-shared-[\da-f]+\.js$/.test(name));
assert.ok(worker, 'packaged shared worker');
const bound = 2200; // 1500 ms ordinary first-event budget plus a housekeeping turn and transport.
const slots = 4;
const fixture = await postFixture(dist);

async function scenario(browser, mode) {
  const context = await browser.newContext();
  const until = Math.floor(Date.now() / 1000);
  const sign = (content) =>
    fixture.sign({
      pubkey: fixture.pubkey,
      kind: 1,
      created_at: until - 1,
      tags: [],
      content,
    });
  const notes = await Promise.all(Array.from({ length: slots * 2 + 1 }, (_, i) => sign(mode + i)));
  const focused = notes.pop();
  const filters = Array.from({ length: slots }, (_, i) => ({
    kinds: [1],
    ids: notes
      .slice(i * 2, i * 2 + 2)
      .map((e) => e.id)
      .sort(),
    until,
    limit: 2,
  }));
  const active = new Set();
  const first = new Map();
  const closes = new Map();
  const timers = [];
  const replays = [];
  const eoseDelay = 3800;
  let focusReq,
    queued,
    held,
    peak = 0;
  const route = fixture.caseRoutes(mode, [], [], '', {
    wire(_route, [kind, wire]) {
      if (kind === 'REQ') active.add(wire);
      if (kind === 'CLOSE') {
        active.delete(wire);
        closes.set(wire, Date.now());
      }
      peak = Math.max(active.size, peak);
    },
    request(ws, wire, [filter]) {
      const send = (...frame) => ws.send(JSON.stringify(frame));
      if (filter.ids?.includes(focused.id)) {
        focusReq = Date.now();
        send('EVENT', wire, focused);
        send('EOSE', wire);
        return true;
      }
      const index = filters.findIndex((f) => f.ids[0] === filter.ids?.[0]);
      if (index < 0) return false;
      if (first.has(index)) {
        const original = first.get(index);
        replays.push({ index, wire, filter, original });
        const finish = () => {
          const [a, b] = notes.slice(index * 2, index * 2 + 2);
          send('EVENT', wire, a);
          send('EVENT', wire, a);
          send('EVENT', wire, b);
          send('EOSE', wire);
        };
        // In the delayed arm the retired wire's real EOSE arrives during replay.
        if (mode === 'delayed')
          timers.push(setTimeout(finish, original.at + eoseDelay + 80 - Date.now()));
        else finish();
      } else {
        const original = { wire, filter, at: Date.now() };
        first.set(index, original);
        if (mode === 'delayed')
          timers.push(
            setTimeout(() => {
              original.eoseAt = Date.now();
              send('EOSE', wire);
            }, eoseDelay),
          );
      }
      return true;
    },
  });
  try {
    await context.route('**/*', (route) =>
      route.request().url().startsWith(`${fixture.base}/`) ? route.continue() : route.abort(),
    );
    const page = await context.newPage();
    await page.goto(`${fixture.base}/LICENSE.txt`);
    await page.evaluate(
      async ({ worker, relay }) => {
        const port = new SharedWorker(`/${worker}`, { type: 'module' }).port;
        const send = (message) => port.postMessage(message);
        window.messages = [];
        const visible = [];
        window.openRead = (sub, filter, focus) => {
          visible.push(sub);
          send({ t: 'open', sub, query: { source: 'custom', applet: { filter, events: true } } });
          send({ t: 'window', sub, anchor: 'top', before: 0, after: 10, liveAbove: true });
          send({
            t: 'hint',
            hint: {
              visibleSubs: visible,
              focusedSub: focus ? sub : undefined,
              pageHidden: false,
              idle: false,
              saveData: false,
            },
          });
        };
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('Worker readiness timed out')), 10000);
          port.onmessage = ({ data }) => {
            if (data.t === 'ready') {
              clearTimeout(timer);
              resolve();
            }
            if (data.t === 'rows' || data.t === 'patch')
              window.messages.push({ at: Date.now(), data });
          };
        });
        send({ t: 'relays', relays: [{ url: relay, read: true, write: false, search: false }] });
      },
      { worker, relay: route.readerUrl },
    );
    await page.evaluate((filters) => {
      filters.forEach((filter, index) => window.openRead(`old${index}`, filter, false));
    }, filters);
    const start = Date.now();
    while (first.size < slots && Date.now() - start < 4000) await sleep(20);
    assert.equal(first.size, slots, 'all older filters admitted');
    held = active.size;
    queued = await page.evaluate((id) => {
      const at = Date.now();
      window.openRead('focus', { ids: [id], kinds: [1], limit: 1 }, true);
      return at;
    }, focused.id);
    await page.waitForFunction(
      (id) =>
        window.messages.some(
          ({ data }) => data.sub === 'focus' && JSON.stringify(data).includes(id),
        ),
      focused.id,
      { timeout: 8000 },
    );
    const replayDeadline = Date.now() + 1000;
    while (!replays.length && Date.now() < replayDeadline) await sleep(20);
    const [replay] = replays;
    if (replay)
      await page.waitForFunction(
        ({ sub, ids }) =>
          ids.every((id) =>
            window.messages.some(
              ({ data }) => data.sub === sub && JSON.stringify(data).includes(id),
            ),
          ),
        { sub: `old${replay.index}`, ids: filters[replay.index].ids },
        { timeout: 5000 },
      );
    const rows = new Map();
    let projected;
    for (const { at, data } of await page.evaluate(() => window.messages)) {
      const current = data.t === 'rows' ? data.rows : applyOps(rows.get(data.sub) ?? [], data.ops);
      rows.set(data.sub, current);
      if (data.sub === 'focus' && current.some((r) => r.event?.id === focused.id)) projected ??= at;
    }
    assert.ok(projected && focusReq, 'verified focus row and corresponding REQ');
    const result = {
      mode,
      held,
      peak,
      queueMs: focusReq - queued,
      firstRowMs: projected - queued,
      oldestAtFocusMs: queued - Math.min(...[...first.values()].map((r) => r.at)),
      replays: replays.length,
      resumedRows: replay
        ? rows
            .get(`old${replay.index}`)
            ?.map((r) => r.event?.id)
            .sort()
        : [],
    };
    console.log(JSON.stringify(result));
    if (replay) {
      assert.ok(closes.has(replay.original.wire) && closes.get(replay.original.wire) <= focusReq);
      if (mode === 'delayed')
        assert.ok(replay.original.eoseAt > focusReq, 'started before old EOSE');
      else assert.equal(replay.original.eoseAt, undefined);
      assert.notEqual(replay.wire, replay.original.wire);
      assert.deepEqual(replay.filter, replay.original.filter);
      assert.deepEqual(result.resumedRows, filters[replay.index].ids);
    }
    return result;
  } finally {
    for (const timer of timers) clearTimeout(timer);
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
  const results = [];
  for (const mode of ['missing', 'delayed']) results.push(await scenario(browser, mode));
  for (const r of results) {
    assert.equal(r.held, slots);
    assert.equal(r.peak, slots);
    assert.ok(r.queueMs >= 0 && r.queueMs <= bound, `${r.mode} focused REQ exceeded ${bound} ms`);
    assert.ok(r.firstRowMs <= bound, `${r.mode} focused row exceeded ${bound} ms`);
    assert.equal(r.replays, 1, 'unfinished owner resumes');
  }
  console.log('ok relay scheduler');
} finally {
  await browser?.close();
  await fixture.close();
}
