import assert from 'node:assert/strict';
import { pane, revision, saved, synced, tag, trace, width } from './wm-sync-fixture.mjs';

const initial = {
  type: 'split',
  id: 'rapid',
  dir: 'col',
  sizes: [0.36, 0.34, 0.3],
  children: [
    pane('settings', 'settings'),
    pane('source', 'docs', 'global', 'search'),
    pane('target', 'stats', 'bookmarks'),
  ],
};
const tab = (page, id) => page.locator(`.tab[data-view="${id}"]`);
const handle = (page) => page.locator('[data-split="rapid"] > .handle').first();
const tabs = (tree) => tree.children.map((child) => child.tabs);

async function point(locator, across = 0.5) {
  const box = await locator.boundingBox();
  assert.ok(box);
  return { x: box.x + box.width * across, y: box.y + box.height / 2 };
}

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y);
  await page.mouse.up();
}

async function move(page, id, destination, across) {
  await drag(page, await point(tab(page, id), 0.3), await point(destination, across));
}

async function resize(page, delta) {
  const start = await point(handle(page));
  await drag(page, start, { ...start, y: start.y + delta });
  const end = await point(handle(page));
  assert.ok(Math.abs(end.y - start.y - delta) <= 1, 'resize did not commit');
  return end.y;
}

async function rendered(page) {
  return page
    .locator('.wm [data-pane]')
    .evaluateAll((panes) =>
      panes.map((pane) => [...pane.querySelectorAll('.tab')].map((tab) => tab.dataset.view)),
    );
}

export async function checkLayoutRevert({
  device,
  wait,
  closes,
  writes,
  relay,
  browser,
  dedicated,
}) {
  const mode = { browser, transport: dedicated ? 'dedicated' : 'shared' };
  const a = await device(width, 'rapid', true, 'local', true, 'light', initial);
  await synced(a);
  const b = await a.context().newPage();
  await b.goto(a.url());
  await b.locator('.acct:not(.out)').waitFor();
  await synced(b);
  await wait(() => closes.length === 2, 'both pages must settle their startup read');
  const now = new Date();
  for (const page of [a, b]) {
    await page.clock.install({ time: now });
    await page.clock.pauseAt(new Date(now.getTime() + 1000));
  }
  // Hold a real sibling storage notification, as a backgrounded page can when its task queue stalls.
  await a.evaluate(() => {
    window.holdLayout = true;
  });
  await move(b, 'search', tab(b, 'docs'), 0.2);
  await resize(b, -18);
  await b.clock.runFor(500);
  await a.waitForFunction(() => window.heldLayoutEvents.length, null, { polling: 50 });
  const older = await saved(b);
  assert.deepEqual(tabs(older)[1], ['search', 'docs', 'global']);
  assert.deepEqual(await rendered(a), tabs(initial));
  let acknowledge;
  relay.nextWrite = (reply) => {
    acknowledge = reply;
  };
  await b.clock.fastForward(60_100);
  await wait(() => acknowledge, 'the older layout did not reach the relay');
  const earlier = writes[0];
  // B opened last, so A is a background tab whose frames Chrome throttles to about one a second; each pointer move
  // then waits for a frame. The held OK must arrive within the Worker's 5 s write bound, so A edits in front.
  await a.bringToFront();

  await move(a, 'global', tab(a, 'docs'), 0.2);
  await resize(a, 21);
  const targetBody = a.locator('[data-pane="target"] > .body');
  await move(a, 'docs', targetBody, 0.5);
  await move(a, 'search', tab(a, 'global'), 0.2);
  await resize(a, -8);
  const lastY = await resize(a, 15);
  const lastTabs = await rendered(a);
  assert.deepEqual(lastTabs, [['settings'], ['search', 'global'], ['stats', 'bookmarks', 'docs']]);
  assert.equal(writes.length, 1, 'the rapid gestures escaped the relay debounce');

  // Replay the notifications before the old local debounce could commit A's edits.
  await a.evaluate(() => {
    window.holdLayout = false;
    for (const event of window.heldLayoutEvents)
      window.dispatchEvent(new StorageEvent('storage', event));
  });
  const after = await rendered(a);
  const afterY = (await point(handle(a))).y;
  trace('rapid sibling layout edits', {
    ...mode,
    older: { tabs: tabs(older), weights: older.sizes, signed: revision(earlier) },
    last: { tabs: lastTabs, divider: lastY },
    after: { tabs: after, divider: afterY, weights: (await saved(a)).sizes },
  });
  assert.deepEqual(after, lastTabs, 'the older storage event reverted the last tab moves');
  assert.equal(afterY, lastY, 'the older storage event reverted the last resize');
  const durable = await saved(a);
  assert.deepEqual(tabs(durable), lastTabs, 'the last action is missing from storage');
  await b.waitForFunction(
    (expected) =>
      JSON.stringify(
        [...document.querySelectorAll('.wm [data-pane]')].map((pane) =>
          [...pane.querySelectorAll('.tab')].map((tab) => tab.dataset.view),
        ),
      ) === JSON.stringify(expected),
    lastTabs,
    { polling: 50 },
  );
  assert.equal((await point(handle(b))).y, lastY);
  acknowledge();
  await b.waitForFunction(
    ({ tag, id, expected }) => {
      const key = Object.keys(localStorage).find((key) => key.endsWith(`:${tag}`));
      const meta = JSON.parse(localStorage.getItem(key) ?? '{}');
      return (
        meta.id === id &&
        meta.pending &&
        JSON.stringify(JSON.parse(meta.pending).layouts[0].sizes) === expected
      );
    },
    { tag, id: earlier.id, expected: JSON.stringify(durable.sizes) },
    { polling: 50 },
  );
  for (const page of [a, b]) {
    await page.reload();
    await page.locator('.acct:not(.out)').waitFor();
    await synced(page);
    assert.deepEqual(await saved(page), durable);
    assert.deepEqual(await rendered(page), lastTabs);
    assert.equal((await point(handle(page))).y, lastY);
  }
  console.log(
    `ok layout revert ${width} ${mode.browser} ${mode.transport}: latest tabs and sizes survive echo, second page and reload`,
  );
}
