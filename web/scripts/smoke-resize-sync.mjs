import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import {
  committedTree,
  lastEdit,
  meta,
  pane,
  pointer,
  revision,
  saved,
  synced,
  tag,
  trace,
  width,
  wmFixture,
} from './wm-sync-fixture.mjs';

const split = (id, dir, sizes, ...children) => ({ type: 'split', id, dir, sizes, children });
const initial = split(
  'resize-root',
  'row',
  [0.42, 0.58],
  pane('left', 'settings', 'global'),
  split(
    'resize-col',
    'col',
    [0.46, 0.54],
    pane('top', 'docs'),
    split(
      'resize-row',
      'row',
      [0.5, 0.5],
      pane('inner-left', 'bookmarks'),
      pane('inner-right', 'search'),
    ),
  ),
);
const weights = (tree) => [tree.sizes, tree.children[1].sizes, tree.children[1].children[1].sizes];
const dividers = (page) =>
  page.locator('[data-split^="resize-"] > .handle').evaluateAll((handles) =>
    handles.map((handle) => {
      const { x, y } = handle.getBoundingClientRect();
      return handle.parentElement.classList.contains('row') ? x : y;
    }),
  );
const flushLayout = (page) => page.clock.runFor(450);
const shots = process.env.LAVA89_RESIZE_SHOTS;

async function drag(page, p, id, axis, delta) {
  const handle = page.locator(`[data-split="resize-${id}"] > .handle`);
  const before = await handle.boundingBox();
  assert.ok(before, `${id} handle missing`);
  const x = Math.round(before.x + before.width / 2);
  const y = Math.round(before.y + before.height / 2);
  const nextX = x + (axis === 'x' ? delta : 0);
  const nextY = y + (axis === 'y' ? delta : 0);
  await p.start({ x, y });
  await p.move({ x: nextX, y: nextY });
  const preview = await handle.boundingBox();
  assert.ok(
    (preview[axis] - before[axis]) * Math.sign(delta) > 2,
    `${id} preview did not follow drag`,
  );
  await p.end();
  const committed = await handle.boundingBox();
  assert.ok(Math.abs(committed[axis] - preview[axis]) < 1, `${id} snapped on pointer release`);
  return [before[axis], preview[axis], committed[axis]];
}

async function rapid(page) {
  const p = await pointer(page);
  const previews = [];
  try {
    for (const [id, axis, delta] of [
      ['row', 'x', 15],
      ['col', 'y', 31],
      ['row', 'x', -8],
      ['col', 'y', 12],
    ]) {
      const prior = await committedTree(page);
      previews.push(await drag(page, p, id, axis, delta));
      assert.notDeepEqual(await committedTree(page), prior, `${id} release did not commit locally`);
    }
    assert.equal(
      await page.locator('.docs .dtoc .ditem.on').count(),
      0,
      'a short divider drag activated a nearby Documentation link',
    );
    return previews;
  } finally {
    await p.detach();
  }
}

async function reload(page, expected) {
  const before = await dividers(page);
  await page.reload();
  await page.locator('.acct:not(.out)').waitFor();
  assert.deepEqual(await saved(page), expected, 'reload replaced the saved tree');
  await page.locator('[data-split="resize-row"] > .handle').waitFor();
  assert.deepEqual(await dividers(page), before, 'reload moved a divider');
}

export async function checkResizeSync(fixture) {
  const { wait, wake, reqs, writes, decode } = fixture;
  const { start, beginRead } = wmFixture(fixture, initial);
  const pass = async (page, events, whileHeld) => {
    const deliver = await beginRead(page);
    await whileHeld?.();
    await deliver(events);
  };

  const off = await start('off', false);
  const offPreview = await rapid(off);
  await flushLayout(off);
  const offTree = await saved(off);
  assert.notDeepEqual(weights(offTree), weights(initial), 'opt-out rapid drags did not persist');
  await reload(off, offTree);
  await wake(off, true);
  assert.equal(reqs.length + writes.length, 0, 'opted-out profile used layout sync');
  trace('opt-out previews, releases and reload', {
    previews: offPreview,
    weights: weights(offTree),
  });

  const a = await start('a', true);
  const p = await pointer(a);
  await drag(a, p, 'root', 'x', 8);
  await p.detach();
  await flushLayout(a);
  const firstA = await saved(a);
  // Reproduce a delayed edit. Timestamps follow edit time even when A publishes last.
  const b = await start('b', true, firstA, new Date(Date.now() - 10000));
  const bPreview = await rapid(b);
  await flushLayout(b);
  const firstB = await saved(b);
  assert.equal(writes.length, 0, 'a rapid series published before the quiet interval');
  await b.clock.fastForward(60_100);
  await wait(() => writes.length === 1, 'device B did not publish');
  const stale = writes[0];
  assert.deepEqual(decode(stale), firstB);
  await a.clock.fastForward(60_100);
  await wait(() => writes.length === 2, 'device A did not publish');
  const echo = writes[1];
  assert.ok(echo.created_at > stale.created_at);
  assert.deepEqual(decode(echo), firstA);
  await synced(a);
  const throttleEnds = Date.now() + 60_100;
  trace('first publications', {
    stale: revision(stale),
    echo: revision(echo),
    previews: bPreview,
    before: weights(firstA),
    staleWeights: weights(firstB),
  });

  let latest;
  let latestDividers;
  await pass(a, [stale], async () => {
    const previews = await rapid(a);
    await flushLayout(a);
    latest = await saved(a);
    latestDividers = await dividers(a);
    assert.deepEqual(latest, firstB, 'both devices must reproduce the same resized content');
    trace('A edited during delayed read', { previews, weights: weights(latest) });
  });
  assert.deepEqual(await saved(a), latest, 'stale read immediately replaced the newer resize');
  const afterStale = await meta(a);
  assert.equal(afterStale.id, echo.id);
  const pending = await lastEdit(a);
  assert.notEqual(pending.edit, afterStale.edit, 'stale read settled a fresh edit');
  assert.deepEqual(JSON.parse(pending.pending).layouts[0], latest);
  await a.clock.fastForward(60_100);
  await a.waitForFunction(
    ({ tag, before }) => {
      const key = Object.keys(localStorage).find((key) => key.endsWith(`:${tag}`));
      const status = document.querySelector('[data-entry="relaySync"] .syncline span');
      return (
        key &&
        JSON.parse(localStorage.getItem(key)).attempt > before &&
        /^(Synced|Sync did not finish)/.test(status?.textContent ?? '')
      );
    },
    { tag, before: afterStale.attempt },
  );
  if ((await meta(a)).pending) {
    // The production Worker rate-limits by real time even when the page clock advances.
    await delay(Math.max(0, throttleEnds - Date.now()));
    await a.clock.fastForward(60_100);
  }
  await a.waitForFunction((tag) => {
    const key = Object.keys(localStorage).find((key) => key.endsWith(`:${tag}`));
    return key && !JSON.parse(localStorage.getItem(key)).pending;
  }, tag);
  const afterWrite = await meta(a);
  assert.equal(afterWrite.edit, pending.edit);
  trace('A finished second write', {
    writes: writes.length,
    at: afterWrite.at,
    id: afterWrite.id.slice(0, 12),
  });

  await pass(a, [echo, stale]); // Newest-first on the wire, then an older delivery.
  const afterEcho = await saved(a);
  if (shots) await a.screenshot({ path: join(shots, `resize-${width}.png`) });
  trace('A after its prior echo and older delivery', { weights: weights(afterEcho) });
  assert.deepEqual(
    weights(afterEcho),
    weights(latest),
    'prior echo rolled back the newer local resize',
  );
  assert.deepEqual(await dividers(a), latestDividers, 'prior echo moved the rendered dividers');
  assert.equal(writes.length, 3, 'newer local resize did not publish exactly once');
  const committed = writes[2];
  assert.ok(committed.created_at > echo.created_at);
  assert.deepEqual(decode(committed), latest);
  await reload(a, latest);
  await synced(a);

  await pass(b, [committed, stale]);
  assert.equal(
    (await meta(b)).id,
    committed.id,
    'device B did not adopt the newest signed revision',
  );
  assert.deepEqual(await saved(b), latest);
  const remotePreview = await rapid(b);
  await flushLayout(b);
  const remote = await saved(b);
  const remoteDividers = await dividers(b);
  await b.clock.fastForward(60_100);
  await wait(() => writes.length === 4, 'later resize from device B did not publish');
  await synced(b);
  const remoteEvent = writes[3];
  assert.ok(remoteEvent.created_at > committed.created_at);
  assert.deepEqual(decode(remoteEvent), remote);
  await pass(a, [remoteEvent, committed, stale]);
  const received = await meta(a);
  assert.equal(received.id, remoteEvent.id);
  assert.deepEqual(JSON.parse(received.base).layouts[0], remote);
  assert.deepEqual(await saved(a), latest, 'remote resize replaced matching local sizes');
  assert.notDeepEqual(remoteDividers, latestDividers);
  assert.deepEqual(await dividers(a), latestDividers, 'remote resize moved local dividers');
  await reload(a, latest);
  await synced(a);
  await a.clock.fastForward(60_100);
  assert.equal(writes.length, 4, 'remote resize echoed back to the relay');
  trace('later B revision adopted with local sizes on A', {
    revision: revision(remoteEvent),
    previews: remotePreview,
    remote: weights(remote),
    local: weights(latest),
  });
  console.log(
    `ok resize sync ${width}: rapid nested drags, reload, delayed revision and echo, later remote resize`,
  );
}
