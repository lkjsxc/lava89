import assert from 'node:assert/strict';

import {
  adopted,
  committedTree,
  meta,
  pane,
  phone,
  pointer,
  saved,
  synced,
  trace,
  width,
  wireTree,
  wmFixture,
} from './wm-sync-fixture.mjs';

const initial = {
  type: 'split',
  id: 'work',
  dir: 'col',
  sizes: [0.32, 0.34, 0.34],
  children: [
    pane('settings', 'settings'),
    pane('source', 'docs', 'global'),
    pane('dest', 'stats', 'stats~relays'),
  ],
};
const tab = (page, view) => page.locator(`.tab[data-view="${view}"]`);
const body = (page, id) => page.locator(`[data-pane="${id}"] > .body`);
const handle = (page) => page.locator('[data-split="work"] > .handle').first();
const tabs = (page, id) =>
  page.locator(`[data-pane="${id}"] .tab`).evaluateAll((nodes) => nodes.map((n) => n.dataset.view));

async function point(el, fx = 0.5, fy = 0.5) {
  await el.scrollIntoViewIfNeeded();
  const box = await el.boundingBox();
  assert.ok(box);
  return { x: Math.round(box.x + box.width * fx), y: Math.round(box.y + box.height * fy) };
}

async function dragTab(page, p, from, to, fx, fy, held) {
  const dest = await point(to, fx, fy);
  await p.start(await point(tab(page, from), 0.3));
  if (phone) await page.clock.runFor(420);
  await p.move(dest);
  await page.locator('.ghost').waitFor();
  await held?.();
  assert.equal(await page.locator('.ghost').count(), 1, 'remote read cancelled the held tab');
  await p.end();
}

export async function checkWmGestures(fixture) {
  const { wait, reqs, writes, decode } = fixture;
  const { start, beginRead } = wmFixture(fixture, initial);
  async function committed(page, action) {
    const snapshot = await page.evaluate(
      (tree) => {
        const panes = (n) => (n.type === 'pane' ? [[n.id, ...n.tabs]] : n.children.flatMap(panes));
        const dom = [...document.querySelectorAll('.wm [data-pane]')].map((pane) => [
          pane.dataset.pane,
          ...[...pane.querySelectorAll('.tab')].map((t) => t.dataset.view),
        ]);
        const stored = JSON.parse(localStorage.getItem('lkjstr:layout:main'));
        return { pending: panes(tree), dom, saved: panes(stored), weights: tree.sizes };
      },
      await committedTree(page),
    );
    assert.deepEqual(snapshot.pending, snapshot.saved, `${action} tree and saved layout disagree`);
    assert.deepEqual(snapshot.pending, snapshot.dom, `${action} tree and render disagree`);
    trace(action, snapshot);
  }
  async function sequence(page, p, held) {
    await dragTab(page, p, 'global', tab(page, 'docs'), 0.2, 0.5, held);
    assert.deepEqual(await tabs(page, 'source'), ['global', 'docs']);
    await committed(page, 'reorder');
    const start = await point(handle(page));
    await p.start(start);
    await p.move({ ...start, y: start.y + 16 });
    await p.end();
    await committed(page, 'resize');
    await dragTab(page, p, 'docs', body(page, 'dest'), 0.5, 0.5);
    assert.deepEqual(await tabs(page, 'dest'), ['stats', 'stats~relays', 'docs']);
    await committed(page, 'move');
    await dragTab(page, p, 'docs', body(page, 'dest'), 0.92, 0.5);
    assert.equal(await page.locator('.wm .pane').count(), 4, 'edge drop did not split the tile');
    await committed(page, 'split');
    const close = tab(page, 'docs').locator('.x');
    for (let i = 0; i < 5 && (await close.count()); i++) {
      if (phone) await close.tap();
      else await close.click();
    }
    assert.equal(await tab(page, 'docs').count(), 0, 'close left the split tab mounted');
    await committed(page, 'close');
    assert.equal(await page.locator('.wm .pane').count(), 3);
    await page.clock.runFor(450);
    const tree = await saved(page);
    assert.deepEqual(
      tree.children.map((p) => p.tabs),
      [['settings'], ['global'], ['stats', 'stats~relays']],
    );
    assert.notDeepEqual(tree.sizes, initial.sizes);
    trace('resize, reorder, move, split and close committed', {
      sizes: tree.sizes,
      tabs: tree.children.map((p) => p.tabs),
    });
    return tree;
  }

  const failures = [];
  async function check(name, run) {
    try {
      await run();
    } catch (error) {
      trace(name, { failure: error.message });
      failures.push(error);
    }
  }

  // A mounted napplet retains its pane during tab redraws. Resize the retained split twice.
  await check('retained divider', async () => {
    const layout = {
      ...initial,
      children: [...initial.children.slice(0, 2), pane('dest', 'napplet')],
    };
    const page = await start('retained', false, layout);
    const p = await pointer(page);
    await p.start(await point(tab(page, 'global'), 0.3));
    await p.end();
    await page.waitForFunction(() =>
      document.querySelector('.tab[data-view="global"]')?.classList.contains('active'),
    );
    await page.clock.runFor(450);
    for (const dy of [19, -11]) {
      const before = await saved(page);
      const start = await point(handle(page));
      await p.start(start);
      await p.move({ ...start, y: start.y + dy });
      const preview = (await handle(page).boundingBox()).y;
      await p.end();
      await page.clock.runFor(450);
      const after = await saved(page);
      trace('retained divider after tab redraw', {
        dy,
        preview,
        before: before.sizes,
        after: after.sizes,
      });
      assert.notDeepEqual(after.sizes, before.sizes, 'retained handle discarded the drag');
      assert.equal((await handle(page).boundingBox()).y, preview);
    }
    await p.detach();
  });

  const off = await start('off', false);
  const offPointer = await pointer(off);
  await sequence(off, offPointer);
  await offPointer.detach();
  await off.reload();
  await tab(off, 'global').waitFor();
  assert.deepEqual(await tabs(off, 'source'), ['global']);
  assert.equal(reqs.length + writes.length, 0);

  const a = await start('a', true);
  const b = await start('b', true);
  const c = await start('c', true);
  const stationary = await start('stationary', true);
  const bp = await pointer(b);
  // The rival operation removes the very tab A is about to hold.
  await dragTab(b, bp, 'global', body(b, 'dest'), 0.5, 0.5);
  await bp.detach();
  await b.clock.fastForward(60_100);
  await wait(() => writes.length === 1, 'B did not publish');
  await synced(b);
  const rival = writes[0];
  trace('B published competing move', { id: rival.id, at: rival.created_at, tree: decode(rival) });

  const sp = await pointer(stationary);
  const finishRead = await beginRead(stationary);
  const origin = await point(handle(stationary));
  await sp.start(origin);
  if (phone) await sp.move({ ...origin, y: origin.y + 14 });
  await finishRead([rival], true);
  if (phone) await sp.cancel();
  else await sp.end();
  await sp.detach();
  await synced(stationary);
  await stationary.waitForFunction(() =>
    document.querySelector('[data-pane="dest"] .tab[data-view="global"]'),
  );
  assert.deepEqual(await saved(stationary), adopted(decode(rival), initial));
  trace('clean workspace adopted waiting revision after cancel or stationary release', {
    id: rival.id,
  });

  let cTree;
  await check('held resize', async () => {
    const cp = await pointer(c);
    const deliver = await beginRead(c);
    const startPoint = await point(handle(c));
    await cp.start(startPoint);
    await cp.move({ ...startPoint, y: startPoint.y + 25 });
    const preview = (await handle(c).boundingBox()).y;
    await deliver([rival], true);
    const during = (await handle(c).boundingBox()).y;
    trace('relay read finished during divider hold', { preview, during });
    assert.equal(during, preview, 'relay read interrupted resize before release');
    await cp.end();
    await cp.detach();
    await synced(c);
    // The status settles with the read. The join, and its redraw, follow the release.
    await c.waitForFunction(() =>
      document.querySelector('[data-pane="dest"] .tab[data-view="global"]'),
    );
    assert.equal((await handle(c).boundingBox()).y, preview);
    await c.clock.runFor(450);
    // C keeps its size and takes the rival's move.
    assert.deepEqual(await tabs(c, 'source'), ['docs']);
    assert.deepEqual(await tabs(c, 'dest'), ['stats', 'stats~relays', 'global']);
    cTree = await saved(c);
  });
  // Start the wake before the edit. A dirty edit on hide would otherwise legitimately flush.
  const send = await beginRead(a);
  const ap = await pointer(a);
  await check('held tab', async () => {
    const tree = await sequence(a, ap, () => send([rival]));
    await ap.detach();
    assert.ok(cTree, 'concurrent resize failed to commit');
    // Both devices authored without seeing each other's edit. The later write joins the earlier.
    await a.clock.fastForward(60_100);
    await wait(() => writes.length === 2, 'A did not publish');
    await synced(a);
    assert.deepEqual(decode(writes[1]), wireTree(tree));
    await c.clock.fastForward(60_100);
    await wait(() => writes.length === 3, 'C did not publish');
    await synced(c);
    const joined = decode(writes[2]);
    assert.deepEqual(joined.sizes, cTree.sizes, 'C lost its own sizes');
    assert.deepEqual(
      joined.children.map((p) => p.tabs),
      tree.children.map((p) => p.tabs),
      'C undid the moves A had published',
    );
    const concurrent = writes.slice(1);
    assert.ok(concurrent.every((event) => event.created_at > rival.created_at));
    const [winner, loser] = concurrent.sort(
      (x, y) => y.created_at - x.created_at || x.id.localeCompare(y.id),
    );
    const final = decode(winner);
    for (const [page, frames] of [
      [b, [winner, loser]],
      [c, [loser, winner]],
      [a, [rival, winner]],
    ]) {
      const local = await saved(page);
      await (await beginRead(page))(frames);
      assert.equal((await meta(page)).id, winner.id);
      assert.deepEqual(
        await saved(page),
        adopted(final, local),
        'device failed to converge on winning signed layout',
      );
    }
    const beforeReload = await saved(a);
    await a.reload();
    await synced(a);
    assert.deepEqual(await saved(a), beforeReload);
    await a.clock.fastForward(60_100);
    assert.equal(writes.length, 3, 'adoption or reload echoed a write');
    trace('winning layout adopted and reloaded', { id: winner.id, at: winner.created_at });
  });
  if (failures.length) throw new AggregateError(failures, 'WM gesture regressions');
  console.log(`ok WM gestures ${width}`);
}
