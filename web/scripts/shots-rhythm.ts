// P5 scenes (interface-profile.md): Posting rhythm opened from a profile's More menu, with plenty of notes, with
// few, with nothing to count, and with All selected. Each fails on horizontal scrolling.
import type { Page } from 'playwright-core';

type Scene = (name: string, path: string, act: (page: Page) => Promise<void>) => Promise<void>;

export async function rhythmShots(scene: Scene, lang: 'en' | 'ja'): Promise<void> {
  const view = '.view.rhythmv:visible';
  const open = async (page: Page): Promise<void> => {
    await page.locator('.profile .pbtns .icon').first().click();
    await page
      .locator('.menu button')
      .getByText(lang === 'ja' ? '投稿リズム' : 'Posting rhythm', { exact: true })
      .click();
    await page.locator(`${view} .rhythm[data-settled="true"]`).waitFor();
  };
  const flat = async (page: Page): Promise<void> => {
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
      throw new Error('horizontal overflow');
  };
  await scene('rhythm', '/p/aoi', async (page) => {
    await open(page);
    await flat(page);
  });
  await scene('rhythm-sparse', '/p/komorebi', async (page) => {
    await open(page);
    await flat(page);
  });
  await scene('rhythm-empty', '/p/devbot', async (page) => {
    await open(page);
    await page.locator(`${view} [data-f="rhythm-replies"]`).click();
    await page.locator(`${view} [data-f="rhythm-replies"][aria-pressed="true"]`).waitFor();
    await page.locator(`${view} .rhythm[data-settled="true"]`).waitFor();
    await flat(page);
  });
  await scene('rhythm-all', '/p/aoi', async (page) => {
    await open(page);
    await page.locator(`${view} [data-f="rhythm-all"]`).click();
    await page.locator(`${view} [data-f="rhythm-all"][aria-pressed="true"]`).waitFor();
    await page.locator(`${view} .rhythm[data-settled="true"]`).waitFor();
    await flat(page);
  });
}
