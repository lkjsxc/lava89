// Sustained focus storms against the packaged SharedWorker, on disposable loopback routes.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { applyOps } from '../src/engine/ops.ts';
import { postFixture } from './smoke-post-latency-fixture.mjs';
import { startPage } from './relay-fairness-page.mjs';

const dist = resolve(process.env.LKJSTR_SMOKE_DIST ?? 'dist');
const worker = (await readdir(dist)).find((name) => /^engine-shared-[\da-f]+\.js$/.test(name));
assert.ok(worker, 'packaged shared worker');
const baseline = process.env.LAVA89_FAIRNESS_BASELINE === '1';
const fixture = await postFixture(dist);
const stormMs = 15_000,
  interval = 375,
  drainMs = 8000;
const transientTurns = 8; // Retain changing focus owners for three seconds.
// Owed: continuously retained, ready first-page reader, no physical REQ for 6 seconds.
const owedMs = 6000;
const content = 'x'.repeat(700);
const created_at = Math.floor(Date.now() / 1000) - 1;

async function note(tag, index, kind = 1) {
  return fixture.sign({
    pubkey: fixture.pubkey,
    kind,
    created_at,
    tags: [['t', tag]],
    content: kind === 1 ? `${tag}-${index} ${content}` : '',
  });
}

function custom(filter) {
  return { source: 'custom', applet: { filter, events: true } };
}

async function scenario(browser, slots, thin) {
  const name = `fair-${slots}-${thin ? 'thin' : 'ordinary'}`;
  const focus = await Promise.all(
    Array.from({ length: stormMs / interval }, (_, i) => note(name, i)),
  );
  const visible = await Promise.all(
    Array.from({ length: 10 }, (_, i) => note(name + '-visible', i)),
  );
  const live = await note(name + '-live', 0);
  const later = await note(name + '-live', 1);
  const background = await note(name + '-background', 0, 10030);
  const owners = new Map([
    ['visible', { events: visible, opened: 0 }],
    ['live', { events: [live], opened: 0 }],
    ['background', { events: [background], opened: 0 }],
    ...focus.map((event, i) => [`focus${i}`, { events: [event], opened: 0 }]),
  ]);
  const active = new Map(),
    seen = new Set(),
    requests = new Map(),
    sentIds = new Map();
  let peak = 0,
    rejected = 0,
    req = 0,
    close = 0,
    earlyClose = 0,
    replayBytes = 0,
    replayReqBytes = 0;
  let nextAt = 0,
    cursor = 0,
    liveReleased,
    maxLiveGap = 0,
    laterAt,
    laterRow;
  const bandwidth = thin ? 4096 : 65536;
  const route = fixture.caseRoutes(name, [], [], '', {
    wire(_route, [kind, wire]) {
      if (kind === 'CLOSE') {
        close++;
        if (active.has(wire) && !active.get(wire).answered) earlyClose++;
        if (active.get(wire)?.owners.has('live')) liveReleased = Date.now();
        active.delete(wire);
      }
      if (kind === 'DISCONNECT') active.clear();
    },
    request(ws, wire, filters) {
      req++;
      if (active.size >= slots) {
        rejected++;
        ws.send(JSON.stringify(['CLOSED', wire, 'rate-limited: too many subscriptions']));
        return true;
      }
      const frames = [],
        wireOwners = new Set();
      for (const f of filters) {
        let owner;
        if (f.ids)
          owner = [...owners].find(([, o]) => o.events.some((e) => f.ids.includes(e.id)))?.[0];
        if (f['#t']?.includes(name + '-live')) owner = 'live';
        if (f['#t']?.includes(name + '-visible')) owner = 'visible';
        if (f.kinds?.length === 1 && f.kinds[0] === 10030) owner = 'background';
        if (!owner) continue;
        const o = owners.get(owner);
        o.admitted ??= Date.now();
        wireOwners.add(owner);
        if (owner === 'live' && liveReleased) {
          maxLiveGap = Math.max(maxLiveGap, Date.now() - liveReleased);
          liveReleased = undefined;
        }
        const key = JSON.stringify(f);
        if (seen.has(key)) replayReqBytes += Buffer.byteLength(key);
        seen.add(key);
        requests.set(owner, (requests.get(owner) ?? 0) + 1);
        for (const event of o.events) {
          if (f.ids && !f.ids.includes(event.id)) continue;
          frames.push({ owner, event, text: JSON.stringify(['EVENT', wire, event]) });
        }
      }
      frames.push({ text: JSON.stringify(['EOSE', wire]) });
      active.set(wire, {
        ws,
        frames,
        owners: wireOwners,
        ready: Date.now() + 1250,
        answered: false,
      });
      peak = Math.max(peak, active.size);
      return true;
    },
  });
  // One round-robin output link per relay, not a separate bandwidth budget per wire.
  // Cancellation drops unsent frames. One frame, not a whole page, occupies a turn.
  const timer = setInterval(() => {
    const now = Date.now();
    if (now < nextAt) return;
    const ready = [...active.values()].filter((r) => r.ready <= now && r.frames.length);
    if (!ready.length) return;
    const r = ready[cursor++ % ready.length];
    const frame = r.frames.shift();
    const bytes = Buffer.byteLength(frame.text);
    if (frame.event) {
      const key = frame.owner + ':' + frame.event.id;
      if (sentIds.has(key)) replayBytes += bytes;
      sentIds.set(key, true);
    } else {
      r.answered = true;
      for (const owner of r.owners) owners.get(owner).finished ??= now;
    }
    r.ws.send(frame.text);
    nextAt = now + Math.ceil((1000 * bytes) / bandwidth);
  }, 5);
  let context;
  try {
    const started = await startPage(browser, route.readerUrl, fixture, worker);
    context = started.context;
    const page = started.page;
    const open = async (owner, query, focused) => {
      owners.get(owner).opened = await page.evaluate(
        ({ owner, query, focused }) => window.openRead(owner, query, focused),
        { owner, query, focused },
      );
    };
    const retire = async (owner) => {
      owners.get(owner).retired = await page.evaluate((sub) => window.closeRead(sub), owner);
    };
    // Keep the live, visible and background owners; release transient stale heads.
    await open('live', custom({ kinds: [1], '#t': [name + '-live'], limit: 10 }), 'live');
    const prime = Date.now();
    while (!owners.get('live').finished && Date.now() - prime < 8000) await sleep(20);
    assert.ok(owners.get('live').finished, 'completed live head before focus storm');
    const start = Date.now();
    for (let i = 0; i < focus.length; i++) {
      await sleep(Math.max(0, start + i * interval - Date.now()));
      await open(`focus${i}`, custom({ ids: [focus[i].id], kinds: [1], limit: 1 }), `focus${i}`);
      if (i >= transientTurns) await retire('focus' + (i - transientTurns));
      if (i === 28) {
        laterAt = Date.now();
        owners.get('live').events.push(later);
        for (const [wire, r] of active) {
          if (r.owners.has('live')) {
            r.frames.push({
              owner: 'live',
              event: later,
              text: JSON.stringify(['EVENT', wire, later]),
            });
          }
        }
      }
      if (i === 4) {
        await open(
          'visible',
          custom({ kinds: [1], '#t': [name + '-visible'], until: created_at + 1, limit: 10 }),
          `focus${i}`,
        );
        await open(
          'background',
          { source: 'emoji', show: 'emoji-prefetch', account: fixture.pubkey },
          `focus${i}`,
        );
      }
    }
    for (let i = focus.length - transientTurns; i < focus.length; i++) {
      await sleep(Math.max(0, start + (i + transientTurns) * interval - Date.now()));
      await retire('focus' + i);
    }
    await sleep(Math.max(0, start + stormMs + drainMs - Date.now()));
    const end = Date.now();
    const rows = new Map();
    for (const { at, data } of await page.evaluate(() => window.messages)) {
      const current = data.t === 'rows' ? data.rows : applyOps(rows.get(data.sub) ?? [], data.ops);
      rows.set(data.sub, current);
      const o = owners.get(data.sub);
      if (o && current.some((r) => r.event?.id === o.events[0].id)) o.row ??= at;
      if (data.sub === 'live' && current.some((r) => r.event?.id === later.id)) laterRow ??= at;
    }
    const wait = (o) => Math.min(o.admitted ?? end, o.retired ?? end) - o.opened;
    const rowWait = (o) => Math.min(o.row ?? end, o.retired ?? end) - o.opened;
    const heads = [...owners].filter(([key]) => key.startsWith('focus')).map(([, o]) => o);
    const result = {
      slots,
      thin,
      peak,
      rejected,
      req,
      reqPerMin: Math.round((req * 60000) / (end - start)),
      close,
      closePerReq: Number((close / req).toFixed(2)),
      earlyClose,
      replayBytes,
      replayReqBytes,
      liveWait: wait(owners.get('live')),
      liveReopens: (requests.get('live') ?? 0) - 1,
      liveGapMs: Math.max(maxLiveGap, liveReleased ? end - liveReleased : 0),
      liveNewRowMs: (laterRow ?? end) - laterAt,
      liveNewRow: !!laterRow,
      visibleWait: wait(owners.get('visible')),
      visibleAdmitted: !!owners.get('visible').admitted,
      backgroundWait: wait(owners.get('background')),
      backgroundAdmitted: !!owners.get('background').admitted,
      maxOwnerWait: Math.max(...[...owners.values()].map(wait)),
      maxHeadWait: Math.max(...heads.map(wait)),
      maxHeadRow: Math.max(...heads.map(rowWait)),
      headsWithRows: heads.filter((o) => o.row && o.row <= o.retired).length,
      headsAdmitted: heads.filter((o) => o.admitted && o.admitted <= o.retired).length,
      heads: heads.length,
      visibleRows: new Set(
        rows
          .get('visible')
          ?.filter((r) => r.event)
          .map((r) => r.event.id),
      ).size,
      visibleEose: !!owners.get('visible').finished,
      backgroundEose: !!owners.get('background').finished,
      liveRows: rows.get('live')?.filter((r) => r.event).length ?? 0,
      owedMs,
    };
    console.log(JSON.stringify(result));
    assert.equal(peak, slots, 'saturated physical relay');
    assert.ok(result.headsWithRows > 0, 'verified focus rows');
    if (!baseline) {
      assert.ok(
        result.visibleAdmitted && result.visibleWait <= owedMs + 4000,
        'visible first page admitted',
      );
      assert.equal(result.visibleRows, visible.length, 'visible distinct signed rows');
      assert.ok(result.liveNewRow, 'completed live head resumed and delivered later event');
      assert.ok(
        result.backgroundAdmitted && result.backgroundWait <= owedMs + 8000,
        'background first page admitted',
      );
    }
    return result;
  } finally {
    clearInterval(timer);
    await context?.close();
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
  const results = await Promise.allSettled(
    [1, 2, 4].flatMap((slots) => [false, true].map((thin) => scenario(browser, slots, thin))),
  );
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  console.log(baseline ? 'baseline relay fairness measured' : 'ok relay fairness');
} finally {
  await browser?.close();
  await fixture.close();
}
