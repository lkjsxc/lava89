// The Trending tab (docs/design.md#trending-tab) on the mock's answers: a full count over 6 hours, a partly counted
// hour with "Show all" open on the terms, and Follows over the last hour, which the mock answers empty.
import type { Page } from 'playwright-core';
import type { Scene } from './shots-emoji.ts';

const counted = (page: Page): Promise<unknown> =>
  page.locator('.view[data-kind="trending"]:visible .trend-status:not(:empty)').first().waitFor();
const press = async (page: Page, selector: string): Promise<void> => {
  await page.locator(`.view[data-kind="trending"]:visible ${selector}`).first().click();
  await page.waitForTimeout(400);
  await counted(page);
};

type Launch = (word: string, kind: string) => (page: Page) => Promise<void>;

export async function trendingShots(scene: Scene, open: Launch, lang: 'en' | 'ja'): Promise<void> {
  const launch = open(lang === 'ja' ? 'トレンド' : 'Trending', 'trending');
  await scene('trending', '/', async (page) => {
    await launch(page);
    await page.locator('.view[data-kind="trending"]:visible .trend-body section').first().waitFor();
  });
  await scene('trending-partial', '/', async (page) => {
    await launch(page);
    await press(page, '[data-window="h1"]');
    await press(page, '[data-trend-more="terms"]');
  });
  await scene('trending-empty', '/', async (page) => {
    await launch(page);
    await press(page, '[data-section="follows"]');
    await press(page, '[data-window="h1"]');
  });
}
