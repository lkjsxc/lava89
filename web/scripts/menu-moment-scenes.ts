import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';

const labels = {
  en: {
    around: 'Timeline around this',
    restore: 'Restore tile',
    restoreKey: 'Restore tile (Esc)',
    tile: 'Tile menu',
    maximize: 'Maximize tile',
  },
  ja: {
    around: 'この前後のタイムラインを見る',
    restore: 'タイルを元の大きさに戻す',
    restoreKey: 'タイルを元の大きさに戻す（Esc）',
    tile: 'タイルのメニュー',
    maximize: 'タイルを最大化',
  },
};
export type MenuEvent = 'note' | 'reaction' | 'repost' | 'zap';
const words = async (page: Page) =>
  labels[(await page.locator('html').getAttribute('lang')) === 'ja' ? 'ja' : 'en'];
const view = (page: Page, kind: string) => page.locator(`.view[data-kind="${kind}"]:visible`);
const menu = (page: Page) => page.getByRole('menu');

export async function eventControls(page: Page, kind: MenuEvent) {
  const ordinary = kind === 'note';
  if (!ordinary) {
    await page.keyboard.press('g');
    await page.keyboard.press('n');
  }
  const row = ordinary
    ? view(page, 'home').locator('.list .note:has(> .nrow > .nmain > .acts > .a-more)').first()
    : view(page, 'notifications').locator(`.notif[data-type="${kind}"]`).first();
  const scope = row.locator(ordinary ? ':scope > .nrow > .nmain' : ':scope > .nmain > .nfaces');
  const time = scope.locator(ordinary ? ':scope > .nhead > .tmoment' : ':scope > .tmoment');
  const more = scope.locator(ordinary ? ':scope > .acts > .a-more' : '.actx-more');
  const { around } = await words(page);
  return {
    time,
    more,
    async openMenu() {
      await more.click();
      const item = menu(page).getByRole('menuitem', { name: around, exact: true });
      await item.waitFor();
      return item;
    },
  };
}

export async function restoreMenu(page: Page) {
  const { maximize, restore, restoreKey, tile } = await words(page);
  const strip = page.locator('.pane:has(.tab[data-view^="home"]) > .strip').first();
  const tileMenu = strip.getByTitle(tile, { exact: true });
  const zoom = strip.locator('.zoom').first();
  if (await zoom.isVisible()) {
    await zoom.click();
    assert.equal(await zoom.getAttribute('title'), restoreKey);
    assert.equal(await zoom.getAttribute('aria-label'), restoreKey);
  } else {
    await tileMenu.click();
    await menu(page).getByRole('menuitem').filter({ hasText: maximize }).click();
  }
  await page.locator('.pane.max').waitFor();
  await tileMenu.click();
  const item = menu(page).getByRole('menuitem').filter({ hasText: restore });
  await item.waitFor();
  assert.equal(await item.evaluate((el) => el.firstChild?.textContent), restore);
  return item;
}
