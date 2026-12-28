import assert from 'node:assert/strict';

export const target = '.pane[data-pane="b"]';
export const input = `${target} .view.launcher > input`;
export const tabs = ['docs', 'stats'];
export const many = ['docs', ...Array.from({ length: 34 }, (_, i) => `docs~${i + 2}`)];
const pane = (id, ids, vtabs) => ({ type: 'pane', id, tabs: ids, active: ids[0], vtabs });
export const layout = (ids, vtabs) => ({
  type: 'split',
  id: 'workspace',
  dir: 'col',
  sizes: [0.35, 0.65],
  children: [pane('a', ['settings']), pane('b', ids, vtabs)],
});
const expected = (ids, active = ids[0]) => [
  { id: 'a', tabs: ['settings'], active: 'settings' },
  { id: 'b', tabs: ids, active },
];
const state = (page) =>
  page.locator('.wm .pane').evaluateAll((panes) =>
    panes.map((el) => ({
      id: el.dataset.pane,
      tabs: [...el.querySelectorAll('.tab')].map((tab) => tab.dataset.view),
      active: el.querySelector('.tab.active').dataset.view,
    })),
  );
const tab = (page, id) => page.locator(`${target} .tab[data-view="${id}"]`);
const press = (locator, touch) => (touch ? locator.tap() : locator.click());
const poke = (page, { x, y }, touch) =>
  touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
const doublePoke = async (page, point, touch) => {
  if (!touch) return page.mouse.dblclick(point.x, point.y);
  await poke(page, point, true);
  await poke(page, point, true);
};

async function blank(page, vertical) {
  const point = await page.locator(`${target} .strip`).evaluate((bar, column) => {
    const { left, right, top, bottom } = bar.getBoundingClientRect();
    const last = bar.querySelector('.tab:last-child').getBoundingClientRect();
    const x = Math.round(column ? (left + right) / 2 : (last.right + right) / 2);
    const y = Math.round(column ? (last.bottom + bottom) / 2 : (top + bottom) / 2);
    const hit = document.elementFromPoint(x, y);
    return (column ? y > last.bottom : x > last.right) &&
      (hit === bar || hit?.matches('.tile-focus, .tabrow'))
      ? { x, y }
      : null;
  }, vertical);
  assert.ok(point, 'a real point in the trailing blank area');
  return point;
}

async function focus(page, touch) {
  await page.locator(input).waitFor();
  assert.deepEqual(
    await page.evaluate(async (selector) => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      return {
        filter: document.activeElement.matches(selector),
        editable: document.activeElement.matches('input, textarea, select, [contenteditable]'),
        ever: window.focusedLauncher,
      };
    }, input),
    { filter: !touch, editable: !touch, ever: !touch },
  );
  assert.equal(await page.locator(`${target}.cur`).count(), 1);
}

export async function openFromBlank(page, { vertical, touch }) {
  const point = await blank(page, vertical);
  const settings = '.pane[data-pane="a"] .view[data-kind="settings"]';
  await page.locator(settings).focus();
  await poke(page, point, touch);
  assert.deepEqual(await state(page), expected(['docs']));
  assert.equal(await page.locator('.pane.cur').getAttribute('data-pane'), 'a');
  assert.equal(
    await page.evaluate((selector) => document.activeElement.matches(selector), settings),
    true,
    'one press leaves keyboard focus in the original tile',
  );
  // Separate the witnessed single tap from the next gesture.
  if (touch) await new Promise((done) => setTimeout(done, 400));
  if (!touch) {
    await page.evaluate(() => {
      document.addEventListener(
        'contextmenu',
        (event) => {
          window.blankContextMenu = event.defaultPrevented;
        },
        { once: true },
      );
    });
    await page.mouse.click(point.x, point.y, { button: 'right' });
    assert.equal(await page.evaluate(() => window.blankContextMenu), false);
    await page.mouse.click(point.x, point.y, { button: 'middle' });
    for (const key of ['Shift', 'Control', 'Alt', 'Meta']) {
      await page.keyboard.down(key);
      try {
        await poke(page, point, false);
      } finally {
        await page.keyboard.up(key);
      }
    }
    // Browsers can dispatch a click after a mouse drag within the same element.
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x + (vertical ? 0 : 30), point.y + (vertical ? 30 : 0), {
      steps: 3,
    });
    await page.mouse.move(point.x, point.y);
    await page.mouse.up();
    assert.deepEqual(await state(page), expected(['docs']));
  }
  const withNew = ['docs', 'new'];
  await doublePoke(page, point, touch);
  await focus(page, touch);
  assert.deepEqual(await state(page), expected(withNew, 'new'));
  await doublePoke(page, await blank(page, vertical), touch);
  assert.deepEqual(await state(page), expected(withNew, 'new'));
  await press(tab(page, 'docs').locator('.tab-pick'), touch);
  assert.deepEqual(await state(page), expected(withNew, 'docs'));
  await doublePoke(page, await blank(page, vertical), touch);
  await focus(page, touch);
  assert.deepEqual(await state(page), expected(withNew, 'new'));
}

export async function narrowBlank(page, { touch }) {
  const space = await page
    .locator(`${target} .strip`)
    .evaluate(
      (bar) =>
        bar.getBoundingClientRect().right -
        bar.querySelector('.tab:last-child').getBoundingClientRect().right,
    );
  assert.ok(space > 0 && space <= 30, `narrow blank remainder is ${space}px`);
  const point = await blank(page, false);
  await doublePoke(page, point, touch);
  await focus(page, touch);
  assert.deepEqual(await state(page), expected([...tabs, 'docs~2', 'docs~3', 'new'], 'new'));
}

export async function controls(page, { touch }) {
  await press(tab(page, 'stats').locator('.tab-pick'), touch);
  assert.deepEqual(await state(page), expected(tabs, 'stats'));
  if (!touch) {
    await tab(page, 'stats').locator('.tab-pick').dblclick();
    assert.deepEqual(await state(page), expected(tabs, 'stats'));
  }
  await press(tab(page, 'stats').locator('.x'), touch);
  assert.deepEqual(await state(page), expected(['docs']));
  await press(page.locator(`${target} .strip`).getByTitle('Tile menu', { exact: true }), touch);
  await page.getByRole('menuitem', { name: /^New tab/ }).waitFor();
  assert.deepEqual(await state(page), expected(['docs']));
  await page.keyboard.press('Escape');
  await page.getByRole('menuitem', { name: /^New tab/ }).waitFor({ state: 'hidden' });
  await press(page.locator('.wm .handle'), touch);
  assert.deepEqual(await state(page), expected(['docs']));
  await press(tab(page, 'docs').locator('.tab-pick'), touch);
  await page.locator(`${target} .tile-focus`).press('Enter');
  assert.deepEqual(await state(page), expected(['docs']));
  await press(page.locator('.bar').getByRole('button', { name: 'Commands', exact: true }), touch);
  await press(page.getByRole('option', { name: /^See everything/ }), touch);
  await focus(page, touch);
  assert.deepEqual(await state(page), expected(['docs', 'new'], 'new'));
  await press(tab(page, 'docs').locator('.tab-pick'), touch);
  await page.keyboard.press('Alt+Shift+N');
  await focus(page, false);
  assert.deepEqual(await state(page), expected(['docs', 'new'], 'new'));
}

export async function nativePan(page) {
  const port = await page.locator(`${target} .tabrow`).boundingBox();
  assert.ok(port && port.width > 160);
  const cdp = await page.context().newCDPSession(page);
  const x = Math.round(port.x + port.width * 0.75);
  const y = Math.round(port.y + port.height * 0.5);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (const shift of [25, 50, 75, 100, 125]) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x - shift, y }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(
      (sel) => document.querySelector(sel).scrollLeft > 8,
      `${target} .tabrow`,
    );
    assert.deepEqual(
      await state(page),
      expected(many),
      'native pan preserved the tabs and selection',
    );
  } finally {
    await cdp.detach();
  }
}

export async function overflow(page, { touch, vertical }) {
  const row = page.locator(`${target} .tabrow`);
  const port = vertical ? page.locator(`${target} .strip`) : row;
  const axis = vertical ? 'Top' : 'Left';
  const max = () =>
    port.evaluate(
      (el, column) =>
        column ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth,
      vertical,
    );
  assert.ok((await max()) > 100, 'tab strip genuinely overflows');
  for (const end of [false, true]) {
    const at = end ? await max() : 0;
    await port.evaluate(
      (el, { axis, at }) => {
        el[`scroll${axis}`] = at;
      },
      { axis, at },
    );
    const id = end ? many.at(-1) : many[0];
    const point = await row.evaluate((el, id) => {
      const r = el.querySelector(`[data-view="${id}"]`).getBoundingClientRect();
      const x = Math.round(r.left + (r.right - r.left) * 0.3);
      const y = Math.round((r.top + r.bottom) / 2);
      const hit = document.elementFromPoint(x, y);
      return hit?.closest('.tab')?.dataset.view === id && !hit.closest('.x') ? { x, y } : null;
    }, id);
    assert.ok(point, `visible overflow tab at the ${end ? 'end' : 'start'}`);
    await poke(page, point, touch);
    assert.deepEqual(await state(page), expected(many, id));
    if (end) {
      // The existing focus slot may be visible at the end, even without room for another tab.
      await press(page.locator(`${target} .tile-focus`), touch);
      assert.deepEqual(await state(page), expected(many, id));
    }
  }
}
