// Napplet Home scenes: the main page, then one person's napplets and back to everyone.
import type { Page } from 'playwright-core';

type Scene = (name: string, path: string, act: (page: Page) => Promise<void>) => Promise<void>;
const view = (page: Page) => page.locator('.view[data-kind="napplets"]:visible');

async function openHome(page: Page): Promise<void> {
  await page.keyboard.press('Alt+Shift+N');
  await page.keyboard.type('Napplets');
  await page
    .locator('.ncard > b')
    .getByText(/^(Napplets|ナプレット)$/)
    .first()
    .click();
  await view(page).locator('.napplet-card').first().waitFor();
  await view(page).locator('.npeople .pkind').nth(1).waitFor();
}

export async function nappletHomeShots(scene: Scene): Promise<void> {
  await scene('napplets-home', '/', openHome);
  await scene('napplets-home-person', '/', async (page) => {
    await openHome(page);
    await view(page).locator('.npeople .pkind').nth(2).click();
    await view(page).locator('.npeople .pkind.on').waitFor();
  });
  await scene('napplets-home-back', '/', async (page) => {
    await openHome(page);
    await view(page).locator('.npeople .pkind').nth(2).click();
    await view(page).locator('.npeople .pkind').first().click();
    await view(page).locator('.napplet-card').nth(3).waitFor();
  });
}
