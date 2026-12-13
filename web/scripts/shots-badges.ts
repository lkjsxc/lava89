// The Badges tab on the mock engine: Everyone with its previews, Yours (a missing award and a refused claim), one
// badge with its holders, and one person's badges. A picture at badges.invalid fails on purpose (monogram fallback);
// it is refused here, so nothing leaves the machine.
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';

type Scene = (name: string, path: string, act: (page: Page) => Promise<void>) => Promise<void>;
const view = '.view[data-kind="badges"]:visible';

export async function badgesShots(
  scene: Scene,
  launch: (word: string, kind: string) => (page: Page) => Promise<void>,
  lang: 'en' | 'ja',
): Promise<void> {
  const open = async (page: Page): Promise<void> => {
    await page.route('https://badges.invalid/**', (route) => route.abort());
    await launch(lang === 'ja' ? 'バッジ' : 'Badges', 'badges')(page);
    await page.locator(`${view} .badge-card`).first().waitFor();
  };
  const tab = (page: Page, id: string) =>
    page.locator(`${view} .hub-tabs [data-section="${id}"]`).click();
  await scene('badges', '/', async (page) => {
    await open(page);
    assert.equal(await page.locator(`${view} .hub-section`).count(), 3);
  });
  await scene('badges-mine', '/', async (page) => {
    await open(page);
    await tab(page, 'mine');
    await page.locator(`${view} .badge-missing`).waitFor();
    await page.locator(`${view} .badge-refused`).waitFor();
  });
  await scene('badges-badge', '/', async (page) => {
    await open(page);
    await page.locator(`${view} .badge-card .badge-title`).first().click();
    await page.locator(`${view} .badge-holder`).first().waitFor();
  });
  await scene('badges-person', '/', async (page) => {
    await open(page);
    await page.locator(`${view} .badge-card .badge-title`).first().click();
    await page.locator(`${view} .badge-holder-open`).first().click();
    await page.locator(`${view} .badge-person`).waitFor();
  });
}
