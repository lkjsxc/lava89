// A retained internal Following request does not use ordinary row-gap replanning.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { schnorr } from '@noble/curves/secp256k1.js';
import { startPage } from './relay-fairness-page.mjs';

const pk = (seed) => Buffer.from(schnorr.getPublicKey(Buffer.alloc(32, seed))).toString('hex');
const stamp = Math.floor(Date.now() / 1000) - 5;
function event(seed, kind, tags, content, created_at = stamp) {
  const pubkey = pk(seed);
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
function matches(note, f) {
  return (
    (!f.ids || f.ids.includes(note.id)) &&
    (!f.authors || f.authors.includes(note.pubkey)) &&
    (!f.kinds || f.kinds.includes(note.kind)) &&
    (f.since === undefined || note.created_at >= f.since) &&
    (f.until === undefined || note.created_at <= f.until) &&
    Object.entries(f)
      .filter(([k]) => k.startsWith('#'))
      .every(([k, v]) => note.tags.some(([t, value]) => t === k.slice(1) && v.includes(value)))
  );
}

export async function activityResume(browser, fixture, worker, baseline) {
  const notes = [0, 1, 2].map((i) =>
    event(4, 1, [], `activity target ${i} ${'x'.repeat(1024)}`, stamp + (i === 2 ? 1 : 0)),
  );
  const ids = notes.map((note) => note.id).sort();
  const acts = notes.map((note) =>
    event(
      2,
      7,
      [
        ['e', note.id],
        ['p', note.pubkey],
      ],
      '+',
      stamp + 2,
    ),
  );
  const follow = event(1, 3, [['p', pk(2)]], '');
  const catalog = [follow, ...acts];
  for (const interrupted of [false, true]) {
    let first,
      replay,
      opened,
      eoseAt,
      partialBytes = 0,
      replayBytes = 0,
      replayIds;
    const timers = [];
    const route = fixture.caseRoutes(`resume-activity-${interrupted}`, [], [], '', {
      request(ws, wire, filters) {
        const f = filters.find((f) => f.ids?.some((id) => ids.includes(id)));
        const send = (wireId, note) => {
          const text = JSON.stringify(['EVENT', wireId, note]);
          ws.send(text);
          return Buffer.byteLength(text);
        };
        if (!f) {
          for (const note of catalog.filter((note) =>
            filters.some((filter) => matches(note, filter)),
          ))
            send(wire, note);
          ws.send(JSON.stringify(['EOSE', wire]));
          return true;
        }
        const finish = (rows, retry) => {
          rows.forEach((note, index) =>
            timers.push(
              setTimeout(() => {
                const bytes = send(wire, note);
                if (retry) replayBytes += bytes;
              }, index * 100),
            ),
          );
          timers.push(
            setTimeout(() => {
              ws.send(JSON.stringify(['EOSE', wire]));
              eoseAt = Date.now();
            }, rows.length * 100),
          );
        };
        if (!first) {
          first = wire;
          opened = Date.now();
          assert.deepEqual([...f.ids].sort(), ids);
          partialBytes += send(wire, notes[0]);
          partialBytes += send(wire, notes[0]);
          if (interrupted) timers.push(setTimeout(() => ws.disconnect(), 250));
          else finish(notes.slice(1), false);
        } else if (!replay && interrupted) {
          replay = wire;
          replayIds = [...f.ids].sort();
          assert.notEqual(replay, first);
          ws.send(JSON.stringify(['EOSE', first]));
          send(first, notes[0]);
          finish(
            notes.filter((note) => matches(note, f)),
            true,
          );
        } else {
          ws.send(JSON.stringify(['EOSE', wire]));
        }
        return true;
      },
    });
    const { page, context } = await startPage(browser, route.readerUrl, fixture, worker);
    try {
      await page.evaluate(
        (account) => window.requestActivity({ kind: 'following', account, fetch: true }),
        pk(1),
      );
      await page.waitForFunction(
        () => window.activityMessages.some(({ data }) => !data.pending),
        null,
        { timeout: 15000 },
      );
      const answer = await page.evaluate(() =>
        window.activityMessages.find(({ data }) => !data.pending),
      );
      assert.deepEqual(
        answer.data.rows
          .map((row) => row.note?.id)
          .filter(Boolean)
          .sort(),
        ids,
      );
      assert.ok(eoseAt && opened, 'retained target read reached EOSE');
      if (interrupted) {
        const expected = baseline ? ids : ids.filter((id) => id !== notes[0].id);
        assert.deepEqual(replayIds, expected, 'actual retained selector replay');
      }
      console.log(
        JSON.stringify({
          family: 'retained-activity-exact',
          interrupted,
          baseline,
          partialBytes,
          replayBytes,
          completionMs: eoseAt - opened,
          rowCompletionMs: answer.at - opened,
          rows: ids.length,
        }),
      );
    } finally {
      timers.forEach(clearTimeout);
      await context.close();
    }
  }
}
