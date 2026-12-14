// Reader-state regressions shared by mock and real Worker smoke runs.
import type { Locator, Page } from 'playwright-core';
import { prepareAudioCheck } from './smoke-audio.ts';
import { prepareViewChecks } from './smoke-view-state.ts';

type Check = (name: string, ok: boolean, detail?: unknown) => void;
export async function notesChecks(
  page: Page,
  check: Check,
  id?: string,
  waitMs = 61_000,
): Promise<void> {
  const view = '.view[data-kind="global"]:visible';
  let row = id
    ? page.locator(`${view} [data-key="${id}"]`).first()
    : page.locator(`${view} .note:has(.cw)`).first();
  await row.waitFor();
  const noteId = (await row.getAttribute('data-note')) ?? (await row.getAttribute('data-key'));
  if (!noteId) throw new Error('reader fixture id');
  row = page.locator(`${view} .list > [data-key="${noteId}"]`).first();
  if (await row.locator(':scope > .lnk').count()) await row.locator(':scope > .lnk').click();
  await row.locator('.cw').first().click();
  // The real fixture is long; the mock warning fixture may have a short body.
  const showMore = row.locator('.fold[aria-expanded="false"]');
  if (await showMore.count()) await showMore.click();
  if (id) {
    await row.locator('.link-card:not(.loading)').waitFor();
    check(
      'preview: real Worker replaces the reserved card with service metadata',
      (await row.locator('.lctitle').innerText()).includes('local fixture'),
    );
    check(
      'reader: preview patch keeps the long text unfolded',
      (await row.locator('.text.open').count()) === 1,
    );
  }
  const previewRequests = id
    ? (await (await page.request.get(new URL('/__test_preview_counts', page.url()).href)).json())
        .previewRequests
    : 0;
  const audio = await prepareAudioCheck(page, view, check);
  const original = await row.locator('.content').innerText();
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const change = async (patch: Record<string, unknown>): Promise<void> => {
    await page.evaluate((p) => {
      const key = 'lkjstr:settings';
      const value = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), ...p });
      localStorage.setItem(key, value);
      dispatchEvent(new StorageEvent('storage', { key, newValue: value }));
    }, patch);
    await page.waitForTimeout(150);
  };
  await change({ theme: 'dark', textSize: 16 });
  await audio.redrawn();
  row = page.locator(`${view} [data-note="${noteId}"]`).first();
  check(
    'reader: warning stays open through settings redraw',
    (await row.locator('.content').innerText()) === original,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await change({ language: 'ja' });
  row = page.locator(`${view} [data-note="${noteId}"]`).first();
  check(
    'reader: resize and language remount preserve the reveal',
    (await row.locator('.content').count()) === 1,
  );
  await change({ language: 'en', textSize: 15 });
  // Reload the workspace at its launch width so it selects the same saved layout scope.
  await page.setViewportSize(viewport);
  const verifyViews = await prepareViewChecks(page, check);
  // A minute of real timers, with relay/mock updates supplied by the caller.
  await page.waitForTimeout(waitMs);
  check(
    'reader: live updates never cover a revealed note',
    (await row.locator('.content').count()) === 1,
  );
  if (id)
    check(
      'preview: redraws and live updates fetch each link once',
      (await (await page.request.get(new URL('/__test_preview_counts', page.url()).href)).json())
        .previewRequests === previewRequests,
    );
  await page.reload();
  row = page.locator(`${view} [data-note="${noteId}"]`).first();
  await row.locator('.content').waitFor();
  check(
    'reader: reload preserves the reveal and unfolded text',
    (await row.locator('.content.folded').count()) === 0 &&
      (!id || (await row.locator('.fold[aria-expanded="true"]').count()) === 1),
  );
  // Closing/reopening saves the entire tab state, including reader state.
  await page.locator(view).evaluate((el) => (el as HTMLElement).focus());
  await page.keyboard.press('Alt+Shift+W');
  // The last tab may have become a New tab page, whose field owns typing keys.
  await page
    .locator('input:focus')
    .evaluateAll((fields) => fields.forEach((f) => (f as HTMLInputElement).blur()));
  await page.keyboard.press('Alt+Shift+T');
  await page.locator(`${view} [data-note="${noteId}"] .content`).waitFor();
  check('reader: closed-tab recovery preserves note choices', true);
  await verifyViews();
  await audio.restored();
  await periodChecks(page, check);
  await tabSearchChecks(page, check);
}

export async function periodChecks(page: Page, check: Check): Promise<void> {
  const view = '.view[data-kind="global"]:visible';
  const toggle = page.locator(`${view} .rtoggle`).first();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  const start = page.locator(`${view} .date-control > input`).first();
  await start.fill('11月15日');
  check('date: focused text stays as typed', (await start.inputValue()) === '11月15日');
  await start.press('Tab');
  const year = await page.evaluate(() => new Date().getFullYear());
  check(
    'date: Japanese month/day is normalized after blur',
    (await start.inputValue()) === `${year}/11/15`,
  );
  await start.fill('3d');
  await start.press('Enter');
  const expected = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() - 3);
    return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
  });
  check('date: relative days normalize on Enter', (await start.inputValue()) === expected);
  const before = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('lkjstr:view:'))
      .map((k) => JSON.parse(localStorage.getItem(k) ?? '{}').filter?.start)
      .filter(Boolean)
      .join(),
  );
  await start.fill('abc');
  await start.press('Tab');
  check(
    'date: unreadable text and hint remain',
    (await start.inputValue()) === 'abc' &&
      (await page.locator(`${view} .date-hint:visible`).count()) === 1,
  );
  const after = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('lkjstr:view:'))
      .map((k) => JSON.parse(localStorage.getItem(k) ?? '{}').filter?.start)
      .filter(Boolean)
      .join(),
  );
  check('date: unreadable text keeps the last good filter', before === after);
}

// Results that arrive while tab search is open (people as relays answer, a napplet saved in another browser tab)
// redraw the list where the reader scrolled it; only typing and the arrows move it (owner Post 258017).
async function tabSearchScrollChecks(
  page: Page,
  check: Check,
  button: Locator,
  input: Locator,
): Promise<void> {
  const list = page.locator('.tsearch .tlist');
  await button.click();
  await input.fill('e');
  await page.waitForFunction(() => {
    const el = document.querySelector('.tsearch .tlist');
    return !!el && el.scrollHeight > el.clientHeight * 2;
  });
  await list.hover();
  await page.mouse.wheel(0, 1500);
  await page.waitForFunction(
    () => (document.querySelector('.tsearch .tlist')?.scrollTop ?? 0) > 300,
  );
  const scrolled = await list.evaluate((el) => {
    (el.firstElementChild as HTMLElement & { stale?: boolean }).stale = true;
    return el.scrollTop;
  });
  // Saved napplets changed in another browser tab: the same redraw a people answer makes.
  await page.evaluate(() =>
    dispatchEvent(new StorageEvent('storage', { key: 'lkjstr:saved-napplets', newValue: '[]' })),
  );
  const after = await list.evaluate((el) => ({
    redrawn: !(el.firstElementChild as HTMLElement & { stale?: boolean }).stale,
    top: el.scrollTop,
  }));
  check(
    'tabs: a redraw while open keeps the reader scroll',
    after.redrawn && after.top === scrolled,
    {
      scrolled,
      after,
    },
  );
  await input.press('ArrowUp'); // from the first hit to the last
  const seen = await list.evaluate((el) => {
    const on = el.querySelector('.on')?.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return (
      !!on &&
      on.top >= box.top - 1 &&
      on.bottom <= box.bottom + 1 &&
      el.lastElementChild?.classList.contains('on') === true
    );
  });
  check('tabs: the arrows still bring the choice into view', seen);
  await input.fill('ee');
  check('tabs: typing goes back to the top', (await list.evaluate((el) => el.scrollTop)) === 0);
  await page.keyboard.press('Escape');
}

export async function tabSearchChecks(page: Page, check: Check): Promise<void> {
  const spaces = page.locator('lava89-spaces');
  const current = await spaces.locator('button.on').innerText();
  await spaces.getByRole('button', { name: '7', exact: true }).click();
  await page.locator('.bar .brand').click();
  await page.getByRole('menuitem', { name: 'Documentation', exact: true }).click();
  await page.locator('.view[data-kind="docs"] .dpage').waitFor();
  await spaces.getByRole('button', { name: current, exact: true }).click();
  // Reload exercises the saved layout for the launch width.
  await page.reload();
  const button = page.locator('.bar [data-tab-search]');
  const input = page.locator('.tsearch input');
  await page.locator('.view[data-kind="global"]:visible .note').first().waitFor();
  await button.click();
  check('tabs: button focuses search', await input.evaluate((e) => e === document.activeElement));
  await input.fill('Documentation');
  const result = page.getByRole('option').filter({
    has: page.locator('.tworkspace', { hasText: /^7$/ }),
    hasText: 'Documentation',
  });
  const marker = result.locator('.tworkspace');
  check('tabs: another workspace carries its number', (await marker.innerText()) === '7');
  // Read the position in one pass: a late people result can redraw the list between two calls.
  const index = await page
    .getByRole('option')
    .evaluateAll((els) =>
      els.findIndex(
        (el) =>
          el.querySelector('.tworkspace')?.textContent?.trim() === '7' &&
          !!el.textContent?.includes('Documentation'),
      ),
    );
  if (index < 0) throw new Error('Search did not list workspace 7 Documentation');
  for (let i = 0; i < index; i++) await input.press('ArrowDown');
  if ((await result.getAttribute('aria-selected')) !== 'true')
    throw new Error('Keyboard did not select workspace 7 Documentation');
  await input.press('Enter');
  await page.locator('.view[data-kind="docs"] .dpage').waitFor();
  check(
    'tabs: Enter switches workspace and fronts its tab',
    (await spaces.locator('button.on').innerText()) === '7',
  );
  await button.click();
  await button.click();
  check('tabs: a second press closes search', (await page.locator('.tsearch').count()) === 0);
  await button.click();
  await page.keyboard.press('Escape');
  check('tabs: Escape closes search', (await page.locator('.tsearch').count()) === 0);
  await tabSearchScrollChecks(page, check, button, input);
  await page.setViewportSize({ width: 390, height: 844 });
  // The chips scroll in their own row (44px each at the bottom); everything else, and the row itself, stays inside.
  const fits = await page.locator('.bar').evaluate((bar) => {
    const r = bar.getBoundingClientRect();
    const inside = (e: Element) => {
      const b = e.getBoundingClientRect();
      return b.left >= r.left && b.right <= r.right && b.top >= r.top && b.bottom <= r.bottom;
    };
    return [...bar.querySelectorAll<HTMLElement>('button, lava89-spaces')]
      .filter((e) => e.getBoundingClientRect().width && !e.closest('lava89-spaces > button'))
      .every(inside);
  });
  check('tabs: 390px bar keeps its controls inside it, the chips scroll', fits);
}
