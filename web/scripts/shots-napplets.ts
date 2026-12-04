// Napplet Home scenes: the main page, one person's napplets and back to everyone, and another account (signed out is in scripts/check-napplet-discovery.sh).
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
  await view(page).locator('.event-collection > .note').first().waitFor();
  await view(page).locator('.npeople:not(.ntags) .pkind').nth(1).waitFor();
  // The reactions finish arriving (a pick still loading, then none).
  await page.waitForFunction(
    () => !document.querySelector('.view[data-kind="napplets"] [aria-busy="true"]'),
  );
}

export async function nappletHomeShots(scene: Scene): Promise<void> {
  await scene('napplets-home', '/', openHome);
  await scene('napplets-home-person', '/', async (page) => {
    await openHome(page);
    await view(page).locator('.npeople:not(.ntags) .pkind').nth(2).click();
    await view(page).locator('.npeople:not(.ntags) .pkind.on').waitFor();
  });
  await scene('napplets-home-back', '/', async (page) => {
    await openHome(page);
    await view(page).locator('.npeople:not(.ntags) .pkind').nth(2).click();
    await view(page).locator('.npeople:not(.ntags) .pkind').first().click();
    await view(page).locator('.event-collection > .note').first().waitFor();
  });
  await scene('napplets-home-switched', '/', async (page) => {
    await openHome(page);
    await page.keyboard.press('Alt+Shift+N');
    await page.keyboard.type('Accounts');
    await page
      .locator('.ncard > b')
      .getByText(/^(Accounts|アカウント)$/)
      .first()
      .click();
    await page
      .locator('.view[data-kind="account"]:visible [data-f="use"]:not([aria-current])')
      .first()
      .click();
    await openHome(page);
  });
}
