// Packaged Worker, disposable signing fixture and loopback-only subscriptions.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { postFixture } from './smoke-post-latency-fixture.mjs';

const dist = resolve(process.env.LKJSTR_SMOKE_DIST ?? 'dist');
const worker = (await readdir(dist)).find((name) => /^engine-shared-[\da-f]+\.js$/.test(name));
assert.ok(worker, 'packaged shared worker');
const fixture = await postFixture(dist);
const baseline = process.env.LAVA89_LIMIT_BASELINE === '1';
const reason = 'rate-limited: too many subscriptions';
const bound = 2200;

async function until(predicate, timeout) {
  const start = Date.now();
  while (!predicate() && Date.now() - start < timeout) await sleep(20);
  return predicate();
}

async function startPage(browser, relay) {
  const context = await browser.newContext();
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
      { worker, relay },
    );
    return { context, page };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function scenario(browser, slots, mode) {
  const name = `${slots}-${mode}`;
  const created_at = Math.floor(Date.now() / 1000) - 1;
  const notes = await Promise.all(
    Array.from({ length: slots + 2 }, (_, i) =>
      fixture.sign({ pubkey: fixture.pubkey, kind: 1, created_at, tags: [], content: name + i }),
    ),
  );
  const focused = notes.at(-1);
  const active = new Set();
  const attempts = new Map();
  const timers = [];
  let rejected = 0,
    closes = 0,
    peak = 0,
    offeredPeak = 0,
    refusedAt,
    focusAt,
    recoveryAt;
  let limit = slots;
  const route = fixture.caseRoutes(name, [], [], '', {
    wire(_route, [kind, wire]) {
      if (kind === 'CLOSE') {
        active.delete(wire);
        closes++;
      }
      if (kind === 'DISCONNECT') active.clear();
    },
    request(ws, wire, [filter]) {
      const send = (...frame) => ws.send(JSON.stringify(frame));
      const index = notes.findIndex((note) => filter.ids?.includes(note.id));
      const key = JSON.stringify(filter);
      attempts.set(key, (attempts.get(key) ?? 0) + 1);
      offeredPeak = Math.max(offeredPeak, active.size + 1);
      if (active.size >= limit) {
        rejected++;
        if (!refusedAt) {
          refusedAt = Date.now();
          if (mode === 'notice') {
            // Explicitly scoped NOTICE requires client CLOSE; model a pending wire.
            send('NOTICE', `REQ ${wire}: ${reason}`);
          } else send('CLOSED', wire, reason);
          // Retired wire, unknown wire, unscoped capacity warning and unrelated prose.
          timers.push(
            setTimeout(() => {
              send('CLOSED', wire, reason);
              send('CLOSED', 'unknown', 'rate-limited: slow down');
              send('NOTICE', reason);
              send('NOTICE', `unrelated to subscription ${[...active][0]}: ${reason}`);
              send('NOTICE', 'server maintenance');
            }, 250),
          );
          if (mode !== 'focus')
            timers.push(
              setTimeout(() => {
                limit++;
              }, 28_000),
            );
        } else send('CLOSED', wire, reason);
        return true;
      }
      active.add(wire);
      peak = Math.max(peak, active.size);
      if (refusedAt && limit > slots) recoveryAt ??= Date.now();
      if (mode === 'focus' && index === notes.length - 1) {
        focusAt = Date.now();
        send('EVENT', wire, focused);
        send('EOSE', wire);
      } else if (mode !== 'focus') {
        // Completed live readers remain open, isolating the capacity probe from timeouts.
        send('EOSE', wire);
      }
      return true;
    },
  });
  const { context, page } = await startPage(browser, route.readerUrl);
  try {
    const filters = notes
      .slice(0, slots + 1)
      .map((note) =>
        mode === 'focus'
          ? { kinds: [1], ids: [note.id], until: created_at + 1, limit: 1 }
          : { kinds: [1], authors: [note.id], limit: 1 },
      );
    await page.evaluate(
      (filters) => filters.forEach((f, i) => window.openRead(`old${i}`, f, false)),
      filters,
    );
    assert.ok(await until(() => refusedAt, 6000), 'observed first capacity refusal');
    let queued, firstRowMs;
    if (mode === 'focus') {
      queued = await page.evaluate((id) => {
        const at = Date.now();
        window.openRead('focus', { kinds: [1], ids: [id], limit: 1 }, true);
        return at;
      }, focused.id);
      await until(() => focusAt, baseline ? 4500 : bound);
      if (focusAt) {
        const row = await page.waitForFunction(
          (id) =>
            window.messages.find(
              ({ data }) => data.sub === 'focus' && JSON.stringify(data).includes(id),
            )?.at,
          focused.id,
          { timeout: 4000 },
        );
        firstRowMs = (await row.jsonValue()) - queued;
      }
      // Observe a fixed interval for baseline/candidate counters.
      await sleep(Math.max(0, queued + 4500 - Date.now()));
    } else {
      await sleep(Math.max(0, refusedAt + 29_500 - Date.now()));
      if (!baseline) {
        assert.equal(rejected, 1, 'no further over-capacity attempt during rest');
        assert.equal(active.size, slots, 'original accepted live readers retained');
      }
      await until(() => recoveryAt, 4500);
    }
    const result = {
      mode,
      slots,
      peak,
      offeredPeak,
      rejected,
      closes,
      retries: [...attempts.values()].reduce((total, n) => total + n - 1, 0),
      focusMs: focusAt && focusAt - queued,
      firstRowMs,
      recoveryMs: recoveryAt && recoveryAt - refusedAt,
    };
    console.log(JSON.stringify(result));
    if (!baseline) {
      assert.equal(rejected, 1);
      assert.equal(offeredPeak, slots + 1);
      if (mode === 'focus') {
        assert.equal(peak, slots);
        assert.ok(focusAt && result.focusMs <= bound, 'focused REQ within slice 1 bound');
        assert.ok(firstRowMs <= bound, 'verified focus row within bound');
      } else {
        assert.equal(peak, slots + 1);
        assert.ok(
          result.recoveryMs >= 30_000 && result.recoveryMs <= 34_000,
          'recovered one slot after cooldown',
        );
        assert.equal(closes, mode === 'notice' ? 1 : 0, 'no unrelated close');
      }
    }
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
  // Fresh contexts and relay routes isolate every arm. Run recovery arms in parallel
  // so the wall clock is one cooldown rather than several.
  for (const slots of [1, 2]) await scenario(browser, slots, 'focus');
  const recoveries = await Promise.allSettled([
    scenario(browser, 1, 'closed'),
    scenario(browser, 2, 'notice'),
  ]);
  for (const result of recoveries) if (result.status === 'rejected') throw result.reason;
  console.log(baseline ? 'baseline relay limits measured' : 'ok relay limits');
} finally {
  await browser?.close();
  await fixture.close();
}
