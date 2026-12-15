// Follow packs scenes (design.md#follow-packs): the list from follows and from everyone, a visitor's list, and one
// pack's tab with people ticked. Each fails on horizontal scrolling.
import type { Page } from 'playwright-core';

type Scene = (
  name: string,
  path: string,
  act: (page: Page) => Promise<void>,
  mock?: string,
) => Promise<void>;
type Launch = (word: string, kind: string) => (page: Page) => Promise<void>;

export async function followPackShots(scene: Scene, launch: Launch, lang: 'en' | 'ja') {
  const open = launch(lang === 'ja' ? 'フォローパック' : 'Follow packs', 'follow-packs');
  const list = '.view[data-kind="follow-packs"]:visible';
  const flat = async (page: Page): Promise<void> => {
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
      throw new Error('horizontal overflow');
  };
  const cards = async (page: Page): Promise<void> => {
    await open(page);
    await page.locator(`${list} .fpack`).first().waitFor();
  };
  await scene('fpacks', '/', async (page) => {
    await cards(page);
    await flat(page);
  });
  await scene('fpacks-everyone', '/', async (page) => {
    await cards(page);
    await page.locator(`${list} .hub-tabs [data-section="global"]`).click();
    await page.locator(`${list} .fpack`).nth(3).waitFor();
    await flat(page);
  });
  await scene(
    'fpacks-visitor',
    '/',
    async (page) => {
      await cards(page);
      await flat(page);
    },
    '{"live":false,"accounts":"none"}',
  );
  const pack = async (page: Page, nth: number): Promise<void> => {
    await cards(page);
    await page.locator(`${list} .fpack-title`).nth(nth).click();
    await page.locator('.view[data-kind="follow-pack"]:visible .fpack-member').first().waitFor();
  };
  await scene('fpack', '/', async (page) => {
    await pack(page, 1);
    await flat(page);
  });
  await scene('fpack-picked', '/', async (page) => {
    await pack(page, 0);
    const picks = page.locator('.view[data-kind="follow-pack"]:visible .fpack-member .fpack-pick');
    await picks.nth(0).check();
    await picks.nth(1).check();
    await flat(page);
  });
  // The batch goes out with the exact address and revision: the mock refuses anything else, as the engine does.
  await scene('fpack-sent', '/', async (page) => {
    await pack(page, 0);
    const tab = '.view[data-kind="follow-pack"]:visible';
    await page.locator(`${tab} .fpack-member .fpack-pick`).nth(0).check();
    await page.locator(`${tab} [data-f="follow-selected"]`).click();
    await page
      .locator(`${tab} .fstate`)
      .getByText(lang === 'ja' ? '1人をフォローしました。' : 'Followed 1 person.')
      .waitFor();
    if (await page.locator(`${tab} .fpack-member .fpack-pick:checked`).count())
      throw new Error('selection kept after sending');
  });
}
