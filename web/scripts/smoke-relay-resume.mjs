// Real packaged Worker: paired uninterrupted and interrupted loopback reads.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { applyOps } from '../src/engine/ops.ts';
import { startPage } from './relay-fairness-page.mjs';
import { activityResume } from './relay-resume-activity.mjs';
import { postFixture } from './smoke-post-latency-fixture.mjs';

const dist = resolve(process.env.LKJSTR_SMOKE_DIST ?? 'dist');
const worker = (await readdir(dist)).find((name) => /^engine-shared-[\da-f]+\.js$/.test(name));
assert.ok(worker, 'packaged Worker');
const fixture = await postFixture(dist);
const now = Math.floor(Date.now() / 1000) - 5;
const families = ['exact', 'timeline', 'tag', 'bounded-time'];
const baseline = process.env.LAVA89_RESUME_BASELINE === '1';

function selector(family, notes) {
  const filter = { kinds: [1], since: now - 1, until: now + 2, limit: 3 };
  if (family === 'exact') {
    filter.ids = notes.map((note) => note.id).sort();
    filter.limit = 5;
  } else if (family === 'timeline') {
    filter.authors = [fixture.pubkey];
  } else if (family === 'tag') {
    filter['#t'] = ['resume-tag'];
  }
  return filter;
}

function matches(note, filter) {
  return (
    (!filter.ids || filter.ids.includes(note.id)) &&
    (!filter.authors || filter.authors.includes(note.pubkey)) &&
    (!filter['#t'] || note.tags.some(([k, v]) => k === 't' && filter['#t'].includes(v))) &&
    (filter.since === undefined || note.created_at >= filter.since) &&
    (filter.until === undefined || note.created_at <= filter.until)
  );
}

async function scenario(browser, family, notes, interrupted) {
  const name = `resume-${family}-${interrupted ? 'retry' : 'control'}`;
  const filter = selector(family, notes);
  const timers = [];
  let initial,
    replay,
    opened,
    completed,
    partialBytes = 0,
    replayBytes = 0;
  let oldFrames = 0,
    disconnects = 0,
    originalClose = false;
  const route = fixture.caseRoutes(name, [], [], '', {
    wire(_route, [kind, wire]) {
      if (kind === 'DISCONNECT') disconnects++;
      if (kind === 'CLOSE' && wire === initial) originalClose = true;
    },
    request(ws, wire, filters) {
      const candidate = filters.find(
        (f) =>
          f.kinds?.includes(1) &&
          f.until === filter.until &&
          f.since === filter.since &&
          notes.some((note) => matches(note, f)),
      );
      if (!candidate) return false;
      const send = (id, note) => {
        const frame = JSON.stringify(['EVENT', id, note]);
        ws.send(frame);
        return Buffer.byteLength(frame);
      };
      const finish = (rows) => {
        // The reply data is oldest-first and ties at the page quota.
        // An EVENT duplicate does not count as another row.
        rows.forEach((note) => {
          const bytes = send(wire, note);
          if (wire === replay) replayBytes += bytes;
        });
        ws.send(JSON.stringify(['EOSE', wire]));
        completed ??= Date.now();
      };
      if (!initial) {
        initial = wire;
        opened = Date.now();
        partialBytes += send(wire, notes[0]);
        partialBytes += send(wire, notes[0]);
        if (interrupted) {
          // Ordinary exact-ID views may replan their local gaps even before
          // disconnection. Otherwise retire the partial wire via socket loss.
          timers.push(
            setTimeout(() => {
              if (!replay) ws.disconnect();
            }, 250),
          );
        } else finish(notes.slice(1, 3));
      } else if (!replay && interrupted) {
        replay = wire;
        // Wrong-generation frames on the new transport must not establish
        // completeness or admit the late extra matching note.
        send(initial, notes[3]);
        ws.send(JSON.stringify(['EOSE', initial]));
        oldFrames = 2;
        timers.push(
          setTimeout(
            () => finish(notes.slice(0, 3).filter((note) => matches(note, candidate))),
            80,
          ),
        );
      } else {
        // A late ordinary exact-ID replan may ask a missing ID after EOSE.
        ws.send(JSON.stringify(['EOSE', wire]));
      }
      return true;
    },
  });
  const { page, context } = await startPage(browser, route.readerUrl, fixture, worker);
  try {
    await page.evaluate(
      (filter) =>
        window.openRead(
          'reader',
          {
            source: 'custom',
            applet: { filter, events: true },
          },
          undefined,
        ),
      filter,
    );
    const expected = notes
      .slice(0, 3)
      .map((note) => note.id)
      .sort();
    await page.waitForFunction(
      (ids) =>
        ids.every((id) =>
          window.messages.some(
            ({ data }) => data.sub === 'reader' && JSON.stringify(data).includes(id),
          ),
        ),
      expected,
      { timeout: 10000 },
    );
    await sleep(400);
    const rows = new Map();
    let rowComplete;
    for (const { at, data } of await page.evaluate(() => window.messages)) {
      if (data.sub !== 'reader') continue;
      const current = data.t === 'rows' ? data.rows : applyOps(rows.get(data.sub) ?? [], data.ops);
      rows.set(data.sub, current);
      if (expected.every((id) => current.some((row) => row.event?.id === id))) rowComplete ??= at;
    }
    const ids = (rows.get('reader') ?? [])
      .map((row) => row.event?.id)
      .filter(Boolean)
      .sort();
    assert.deepEqual(ids, expected, name);
    assert.ok(completed && rowComplete && opened, 'completion and verified projection');
    if (interrupted) {
      assert.ok(replay && replay !== initial && oldFrames === 2, 'fresh replay generation');
      assert.ok(disconnects || originalClose, 'old wire retired');
    }
    console.log(
      JSON.stringify({
        family,
        interrupted,
        partialBytes,
        replayBytes,
        completionMs: completed - opened,
        rowCompletionMs: rowComplete - opened,
        disconnects,
        originalClose,
        rows: ids.length,
        baseline,
      }),
    );
    return ids;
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
  for (const family of families) {
    const notes = await Promise.all(
      [now, now, now + 1, now].map((created_at, index) =>
        fixture.sign({
          pubkey: fixture.pubkey,
          kind: 1,
          created_at,
          tags: [['t', `resume-${family}`]],
          content: `${family}-${index} ${'x'.repeat(1024)}`,
        }),
      ),
    );
    const control = await scenario(browser, family, notes, false);
    assert.deepEqual(await scenario(browser, family, notes, true), control);
  }
  await activityResume(browser, fixture, worker, baseline);
  console.log('ok relay resume');
} finally {
  await browser?.close();
  await fixture.close();
}
