import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

const baseline = process.argv.includes('--layout-baseline');
const phone = process.argv.includes('--layout-phone');
const scope = phone ? 'phone' : 'wide';
const width = phone ? 390 : 1440;
const pane = (id, tabs, zoom) => ({
  type: 'pane',
  id,
  tabs,
  active: tabs[0],
  ...(zoom ? { zoom } : {}),
});
const split = (id, dir, children, sizes) => ({ type: 'split', id, dir, children, sizes });
const initial = () =>
  split(
    'root',
    'row',
    [
      pane('left', ['global', 'settings', 'account']),
      pane('folded', ['bookmarks'], 'min'),
      split(
        'column',
        'col',
        [
          split(
            'inner',
            'row',
            [pane('home', ['home']), pane('news', ['notifications'])],
            [0.345678912345, 0.654321087655],
          ),
          pane('docs', ['docs']),
          pane('search', ['search']),
        ],
        [0.45, 0.14, 0.41],
      ),
    ],
    [0.313579246813, 0.2, 0.486420753187],
  );
const stored = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('lkjstr:layout:main')));
const pending = (page) =>
  page.evaluate(
    (scope) =>
      Object.keys(localStorage).some(
        (k) => k.endsWith(':lava89:wm:' + scope) && JSON.parse(localStorage.getItem(k)).pending,
      ),
    scope,
  );
const waitStored = (page, tree) =>
  page.waitForFunction((tree) => {
    const canon = (x) =>
      JSON.stringify(x, (_, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
          : value,
      );
    return canon(JSON.parse(localStorage.getItem('lkjstr:layout:main'))) === canon(tree);
  }, tree);
const settle = (page) => page.clock.runFor(600);
const handles = (page, id) => page.locator(`[data-split="${id}"] > .handle:not(.still)`);
const closeEnough = (a, b) => Math.abs(a - b) < 1e-12;
function check(ok, message, details) {
  if (!ok && baseline) console.log('BASELINE divergence:', message, JSON.stringify(details));
  else assert.ok(ok, message + (details ? ': ' + JSON.stringify(details) : ''));
}
async function drag(page, id, delta, whileHeld) {
  const rect = await handles(page, id).first().boundingBox();
  assert.ok(rect, 'missing handle ' + id);
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  if (delta) await page.mouse.move(x + delta, y, { steps: 8 });
  await whileHeld?.();
  await page.mouse.up();
}
async function menu(page, id, label) {
  await page.locator(`[data-pane="${id}"]`).getByTitle('Tile menu', { exact: true }).click();
  await page.locator('.menu button', { hasText: label }).click();
  await settle(page);
}

export async function checkLayoutSizes({ device, reqs, closes, writes, wait, wake, remote }) {
  const a = await device(width, 'layout-a', true, 'local', true, 'light', initial());
  const b = await device(width, 'layout-b', true, 'extension');
  await wait(() => reqs.length === 2 && closes.length === 2, 'initial layout reads');
  await a.clock.install();
  await settle(a);
  const before = await stored(a);
  await drag(a, 'root', 0);
  await settle(a);
  const clicked = await stored(a);
  check(
    JSON.stringify(clicked) === JSON.stringify(before) && !(await pending(a)),
    'no-op handle click dirtied the layout',
    [before.sizes, clicked.sizes],
  );
  await drag(a, 'root', phone ? 20 : 80);
  await settle(a);
  const rootDrag = await stored(a);
  check(
    rootDrag.sizes[0] > before.sizes[0] && closeEnough(rootDrag.sizes[1], before.sizes[1]),
    'root resize or folded weight',
    rootDrag.sizes,
  );
  assert.equal(writes.length, 0, 'published before quiet gate');
  const innerBefore = rootDrag.children[2].children[0].sizes;
  const innerCells = await a
    .locator('[data-split="inner"] > .cell')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
  await drag(a, 'inner', 12);
  await settle(a);
  const after = await stored(a);
  const innerAfter = after.children[2].children[0].sizes;
  check(
    innerAfter[0] > innerBefore[0] && innerAfter[0] < 1 && innerAfter[1] > 0,
    'narrow resize must move towards the pointer without collapsing or resetting weights',
    { innerCells, innerBefore, innerAfter },
  );
  check(
    JSON.stringify(rootDrag.sizes) === JSON.stringify(after.sizes),
    'nested drag changed root weights',
    [rootDrag.sizes, after.sizes],
  );
  check(
    JSON.stringify(rootDrag.children[2].sizes) === JSON.stringify(after.children[2].sizes),
    'nested drag changed parent weights',
  );
  await a.clock.fastForward(60_100);
  await wait(() => writes.length === 1, 'coalesced layout write');
  const published = remote(scope);
  assert.deepEqual(published, after, 'relay differs from persisted device A');
  await b.clock.install({ time: Date.now() - 1_000_000 });
  await wake(b, true);
  await wait(() => reqs.length === 3 && closes.length === 3, 'device B wake read');
  if (baseline) {
    await b.waitForFunction(
      () => JSON.parse(localStorage.getItem('lkjstr:layout:main')).id === 'root',
    );
    await b.clock.runFor(800);
    check(
      isDeepStrictEqual(await stored(b), published),
      'adopted layout differs',
      (await stored(b)).sizes,
    );
  } else {
    await b.waitForFunction(
      () => JSON.parse(localStorage.getItem('lkjstr:layout:main')).id === 'root',
    );
    await settle(b);
    assert.deepEqual(await stored(b), published, 'device B adopted different tree');
  }
  const rendered = await b
    .locator('[data-split]')
    .evaluateAll((els) =>
      els.map((el) => [el.dataset.split, el.classList.contains('row') ? 'row' : 'col']),
    );
  assert.deepEqual(rendered, [
    ['root', 'row'],
    ['column', 'col'],
    ['inner', 'row'],
  ]);
  for (const p of [a, b]) {
    const count = reqs.length;
    await p.reload();
    await p.locator('.acct:not(.out)').waitFor();
    await wait(() => reqs.length > count && closes.length === reqs.length, 'reload read');
    await settle(p);
    if (baseline)
      check(
        isDeepStrictEqual(await stored(p), after),
        'reload tree differs',
        (await stored(p)).sizes,
      );
    else await waitStored(p, published);
    await p.clock.fastForward(60_100);
    assert.equal(writes.length, 1, 'reload echoed layout EVENT');
  }
  const other = await device(phone ? 1440 : 390, 'other-family');
  await wait(() => closes.length === reqs.length && reqs.length >= 6, 'other family read');
  assert.equal((await stored(other)).id, 'other-family', 'viewport family was overwritten');
  console.log(
    JSON.stringify({
      scope,
      before: before.sizes,
      clicked: clicked.sizes,
      root: after.sizes,
      innerCells,
      innerBefore,
      innerAfter,
      writes: writes.length,
      reqs: reqs.length,
    }),
  );
  if (!baseline) {
    // One separate drag in the reverse signer direction. The live frames must not
    // mark a local edit; the release schedules exactly one bounded publication.
    await drag(b, 'root', 0);
    await settle(b);
    assert.equal(await pending(b), false);
    await b.clock.fastForward(60_100);
    assert.equal(writes.length, 1, 'unchanged handle echoed a layout');
    await drag(b, 'root', -10, async () => {
      await settle(b);
      assert.equal(await pending(b), false, 'drag frame dirtied the layout');
      assert.deepEqual(await stored(b), published, 'drag frame persisted before release');
    });
    await settle(b);
    const reverse = await stored(b);
    assert.ok(reverse.sizes[0] < published.sizes[0]);
    assert.equal(reverse.sizes[1], published.sizes[1]);
    assert.equal(writes.length, 1, 'extension wrote before quiet gate');
    await b.clock.fastForward(60_100);
    await wait(() => writes.length === 2, 'single extension drag did not publish once');
    assert.deepEqual(remote(scope), reverse);
    await wake(a, true);
    await waitStored(a, reverse);
    await a.clock.fastForward(60_100);
    assert.equal(writes.length, 2, 'reverse adoption echoed a write');
    console.log(JSON.stringify({ scope, reverse: reverse.sizes, writes: writes.length }));
  }
  if (phone) return;
  // Normal pane menu operations and tab drag against their intended tree.
  await menu(a, 'left', /^Split right$/);
  let tree = await stored(a);
  assert.equal(tree.dir, 'row');
  assert.deepEqual(
    tree.children.slice(0, 2).map((p) => p.tabs),
    [['settings', 'account'], ['global']],
  );
  await menu(a, 'left', /^Split down$/);
  tree = await stored(a);
  assert.equal(tree.children[0].dir, 'col');
  assert.deepEqual(
    tree.children[0].children.map((p) => p.tabs),
    [['account'], ['settings']],
  );
  const src = await a.locator('.tab[data-view="settings"]').boundingBox();
  const body = await a.locator('[data-pane="docs"] > .body').boundingBox();
  assert.ok(src && body);
  await a.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
  await a.mouse.down();
  await a.mouse.move(body.x + body.width / 2, body.y + 2, { steps: 12 });
  await a.mouse.up();
  await settle(a);
  tree = await stored(a);
  assert.equal(tree.children[0].id, 'left', 'last-tab move did not collapse source split');
  const column = tree.children.find((p) => p.id === 'column');
  check(
    isDeepStrictEqual(
      column.children.slice(1, 3).map((p) => p.tabs),
      [['settings'], ['docs']],
    ),
    'top edge of short tile must split above',
    column.children.slice(1).map((p) => p.tabs),
  );
  if (baseline) return;
  await a.locator('.tab[data-view="settings"]').click({ button: 'middle' });
  await settle(a);
  tree = await stored(a);
  assert.deepEqual(
    tree.children
      .find((p) => p.id === 'column')
      .children.slice(1)
      .map((p) => p.tabs),
    [['docs'], ['search']],
  );
  await a.locator('[data-pane="docs"]').getByTitle('Collapse tile', { exact: true }).click();
  await settle(a);
  tree = await stored(a);
  assert.equal(tree.children.find((p) => p.id === 'column').children[1].zoom, 'min');
  await a.clock.fastForward(60_100);
  await wait(() => writes.length === 3, 'split actions did not coalesce');
  assert.deepEqual(remote(scope), tree);
  const reads = reqs.length;
  await b.reload();
  await b.locator('.acct:not(.out)').waitFor();
  await wait(() => reqs.length > reads && reqs.length === closes.length, 'structural reload read');
  await waitStored(b, tree);
  await b.clock.fastForward(60_100);
  assert.equal(writes.length, 3, 'structural adoption echoed a write');
  console.log(
    'ok split right/down, short top-edge drag, last-tab move/close, fold, remote structural adoption',
  );
}
