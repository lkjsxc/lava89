// Maximize and collapse (docs/design.md, the frame): both in the tile menu at every width, one indigo undo button after
// "…" only while a tile is maximized or collapsed, what each state draws, that both are saved through a reload, that Escape and the keys leave and move
// a maximized tile, that a collapsed tile keeps its tab's state, opens on a press or a dropped tab and maximizes at
// once, and that a lone tile offers neither.
import type { Page } from 'playwright-core';

type Check = (name: string, ok: boolean, detail?: unknown) => void;
type Open = (
  given: Record<string, unknown>,
  size?: { width: number; height: number },
) => Promise<Page>;

const pane = (id: string, tabs: string[]) => ({ type: 'pane', id, tabs, active: tabs[0] });
/** Home | Notifications | Post over Accounts. */
const FIXTURE = {
  type: 'split',
  id: 'r',
  dir: 'row',
  sizes: [0.4, 0.3, 0.3],
  children: [
    pane('a', ['home', 'global']),
    pane('b', ['notifications']),
    {
      type: 'split',
      id: 'c',
      dir: 'col',
      sizes: [0.5, 0.5],
      children: [pane('d', ['compose']), pane('e', ['account', 'settings'])],
    },
  ],
};

type Box = { x: number; y: number; width: number; height: number };
const boxes = (page: Page): Promise<Record<string, Box>> =>
  page.locator('.pane').evaluateAll((els) =>
    Object.fromEntries(
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return [el.getAttribute('data-pane'), { x: r.x, y: r.y, width: r.width, height: r.height }];
      }),
    ),
  );
const near = (a?: Box, b?: Box): boolean =>
  !!a &&
  !!b &&
  ['x', 'y', 'width', 'height'].every((k) => Math.abs(a[k as 'x'] - b[k as 'x']) <= 1);
const settle = (page: Page): Promise<void> => page.waitForTimeout(600); // a layout is written 400ms after a change
/** A tile bar's command buttons and their positions from the left edge. */
const buttons = (page: Page, id: string): Promise<[string, number][]> =>
  page.locator(`.pane[data-pane="${id}"] > .strip > button.icon`).evaluateAll((els) => {
    const left = els[0]?.parentElement?.getBoundingClientRect().left ?? 0;
    return els.map((e) => [
      e.getAttribute('title') ?? '',
      Math.round(e.getBoundingClientRect().left - left),
    ]);
  });

export async function zoomChecks(open: Open, check: Check): Promise<void> {
  const page = await open({ 'layout:main': FIXTURE });
  const bar = (id: string) => page.locator(`.pane[data-pane="${id}"] > .strip`);
  /** Opens a tile's "…" menu and picks an item. */
  const pick = async (id: string, item: RegExp): Promise<void> => {
    await bar(id).getByTitle('Tile menu', { exact: true }).click();
    await page.locator('.menu button', { hasText: item }).click();
  };
  const titles = await bar('a')
    .locator(':scope > button.icon')
    .evaluateAll((els) => els.map((e) => e.getAttribute('title') ?? ''));
  check(
    'a wide tile head holds "…" alone: no zoom buttons on an ordinary tile',
    titles.join() === 'Tile menu',
    titles,
  );
  const open4 = await buttons(page, 'a');
  await bar('a').getByTitle('Tile menu', { exact: true }).click();
  const items = await page.locator('.menu button').allInnerTexts();
  check('the tile menu offers no reset', !items.some((x) => /reset/i.test(x)), items);
  check(
    'a wide tile menu starts New tab, Maximize tile, Collapse tile',
    items[0]?.startsWith('New tab') === true &&
      items[1]?.startsWith('Maximize tile') === true &&
      items[2] === 'Collapse tile',
    items,
  );
  await page.keyboard.press('Escape');

  const composer = page.locator('.view[data-kind="compose"] textarea');
  await composer.fill('kept while hidden');
  const wm = await page.locator('.wm').boundingBox();
  const before = await boxes(page);
  await pick('a', /^Maximize tile/);
  const max = await boxes(page);
  check(
    'maximized, Home fills the workspace alone',
    Object.keys(max).join() === 'a' && near(max.a, wm ?? undefined),
    [max, wm],
  );
  const maxHead = await buttons(page, 'a');
  check(
    'maximized, "…" stands where it stood and one indigo button after it restores the tile',
    maxHead.map(([title]) => title).join('|') === 'Tile menu|Restore tile (Esc)' &&
      maxHead[0]?.[1] === open4[0]?.[1] &&
      (await bar('a')
        .locator('.zoom')
        .evaluate((el) => getComputedStyle(el).color)) !==
        (await bar('a')
          .getByTitle('Tile menu', { exact: true })
          .evaluate((el) => getComputedStyle(el).color)),
    [open4, maxHead],
  );
  await bar('a').locator('.zoom').click();
  check('the indigo button restores the tile', (await page.locator('.pane').count()) === 4);
  await pick('a', /^Maximize tile/);
  await settle(page);
  await page.reload();
  await page.waitForSelector('.note');
  check('a maximized tile stays so through a reload', (await page.locator('.pane').count()) === 1);
  await page.keyboard.press('Escape');
  const back = await boxes(page);
  check(
    'Escape shows every tile where it was, and the hidden draft is kept',
    ['a', 'b', 'd', 'e'].every((id) => near(back[id], before[id])) &&
      (await composer.inputValue()) === 'kept while hidden',
    [before, back],
  );
  await page.locator('.tab[data-view="notifications"]').click();
  await page.keyboard.press('Alt+Shift+F');
  check('Alt+Shift+F maximizes the current tile', Object.keys(await boxes(page)).join() === 'b');
  await page.keyboard.press('Alt+Shift+ArrowDown');
  check(
    'the next tile, by keys, is maximized instead',
    Object.keys(await boxes(page)).join() === 'd',
  );
  await page.keyboard.press('Alt+Shift+F');
  check('Alt+Shift+F again shows every tile', (await page.locator('.pane').count()) === 4);

  // Collapse: Notifications in the row stands upright; Post in the column becomes its bar.
  await pick('b', /^Collapse tile$/);
  await pick('d', /^Collapse tile$/);
  const folded = await boxes(page);
  const upright = page.locator('.pane[data-pane="b"].min.upright .tab[data-view="notifications"]');
  check(
    'collapsed in a row: a narrow upright strip that still shows its tab, its room given to Home',
    (folded.b?.width ?? 99) <= 40 &&
      (await upright.isVisible()) &&
      (folded.a?.width ?? 0) > (before.a?.width ?? 0) + 200,
    folded,
  );
  check(
    'collapsed in a column: its bar alone, Accounts taking its height',
    (folded.d?.height ?? 99) <= 40 &&
      (folded.e?.height ?? 0) > (before.e?.height ?? 0) + 300 &&
      (await page.locator('.view[data-kind="compose"]').isVisible()) === false,
    folded,
  );
  await bar('e').getByTitle('Tile menu', { exact: true }).click();
  check(
    'the last open tile of a split cannot collapse',
    await page.locator('.menu button', { hasText: /^Collapse tile$/ }).isDisabled(),
  );
  await page.keyboard.press('Escape');
  await settle(page);
  await page.reload();
  await page.waitForSelector('.note');
  check(
    'collapsed tiles stay so through a reload',
    (await page.locator('.pane.min').count()) === 2,
  );
  await page.locator('.pane[data-pane="d"] .tab[data-view="compose"]').click();
  check(
    'a press on a collapsed tab opens its tile with what it held',
    (await page.locator('.pane[data-pane="d"].min').count()) === 0 &&
      (await composer.inputValue()) === 'kept while hidden',
  );
  // A tab dropped onto the upright strip goes in and opens it.
  const from = await page.locator('.tab[data-view="global"]').boundingBox();
  const into = await page.locator('.pane[data-pane="b"]').boundingBox();
  await page.mouse.move((from?.x ?? 0) + 20, (from?.y ?? 0) + 10);
  await page.mouse.down();
  await page.mouse.move((from?.x ?? 0) + 40, (from?.y ?? 0) + 60, { steps: 4 });
  await page.mouse.move((into?.x ?? 0) + 12, (into?.y ?? 0) + 300, { steps: 8 });
  await page.mouse.up();
  check(
    'a tab dropped onto a collapsed tile opens it',
    (await page.locator('.pane[data-pane="b"]:not(.min) .tab[data-view="global"]').count()) === 1,
    await boxes(page),
  );
  // Collapsed, "…" keeps its place with one indigo Expand after it, and maximize acts from the menu at once.
  const openD = await buttons(page, 'd');
  await pick('d', /^Collapse tile$/);
  const foldD = await buttons(page, 'd');
  check(
    'collapsed, "…" stands where it stood with one indigo Expand button after it',
    foldD[0]?.[1] === openD[0]?.[1] &&
      foldD.map(([title]) => title).join('|') === 'Tile menu|Expand tile',
    [openD, foldD],
  );
  await pick('d', /^Maximize tile/);
  check(
    'a collapsed tile maximizes at once, with what it held',
    Object.keys(await boxes(page)).join() === 'd' &&
      (await composer.inputValue()) === 'kept while hidden',
    await boxes(page),
  );
  await page.keyboard.press('Escape');
  await page.context().close();

  const phone = await open({}, { width: 390, height: 844 });
  check(
    'a lone tile offers neither maximize nor collapse',
    (await phone.locator('.pane').count()) === 1 && (await phone.locator('.zoom').count()) === 0,
  );
  await phone.context().close();

  // A narrow screen draws the same head and menu.
  const small = await open({ 'layout:main': FIXTURE }, { width: 390, height: 844 });
  const head = (await buttons(small, 'a')).map(([title]) => title);
  await small
    .locator('.pane[data-pane="a"] > .strip')
    .getByTitle('Tile menu', { exact: true })
    .click();
  const menu = await small.locator('.menu button').allInnerTexts();
  check(
    'a narrow tile head holds the menu alone; its menu starts New tab, Maximize tile, Collapse tile',
    head.join('|') === 'Tile menu' &&
      /^New tab/.test(menu[0] ?? '') &&
      /^Maximize tile/.test(menu[1] ?? '') &&
      menu[2] === 'Collapse tile',
    [head, menu],
  );
  await small.locator('.menu button', { hasText: /^Maximize tile/ }).click();
  await small.waitForSelector('.pane.max');
  await small.locator('.pane.max > .strip').getByTitle('Tile menu', { exact: true }).click();
  check(
    'narrow, a maximized tile offers to restore it from its menu',
    (await small.locator('.menu button').nth(1).innerText()).startsWith('Restore tile'),
  );
  await small.keyboard.press('Escape');
  await small.context().close();

  // Vertical tabs (a tile's own setting, in its menu): a column at the tile's left, saved with the layout, no other tile moves.
  const col = await open({ 'layout:main': FIXTURE });
  const tabsAt = (id: string) =>
    col
      .locator(`.pane[data-pane="${id}"] .tab`)
      .evaluateAll((els) =>
        els.map((e) => [e.getBoundingClientRect().left, e.getBoundingClientRect().top]),
      );
  const flat = await tabsAt('a');
  const otherBefore = await tabsAt('e');
  await col
    .locator('.pane[data-pane="a"] > .strip')
    .getByTitle('Tile menu', { exact: true })
    .click();
  await col.locator('.menu button', { hasText: /^Vertical tabs/ }).click();
  await col.waitForSelector('.pane[data-pane="a"].vtabs');
  const stacked = await tabsAt('a');
  check(
    'vertical tabs stand one under another at the tile left; another tile is unchanged',
    flat[0]?.[1] === flat[1]?.[1] &&
      stacked[0]?.[0] === stacked[1]?.[0] &&
      (stacked[1]?.[1] ?? 0) > (stacked[0]?.[1] ?? 0) &&
      JSON.stringify(await tabsAt('e')) === JSON.stringify(otherBefore),
    [flat, stacked],
  );
  await settle(col);
  await col.reload();
  await col.waitForSelector('.pane[data-pane="a"].vtabs');
  await col
    .locator('.pane[data-pane="a"] > .strip')
    .getByTitle('Tile menu', { exact: true })
    .click();
  check(
    'the setting survives a reload, and the menu shows it checked',
    (await col.locator('.menu button', { hasText: 'Vertical tabs' }).innerText()).includes('✓') &&
      (await col.locator('.pane[data-pane="e"].vtabs').count()) === 0,
  );
  await col.context().close();
}
