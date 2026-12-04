// Open All relays or one relay with its head and first notes.
import type { Page } from 'playwright-core';

export async function openAllRelays(page: Page): Promise<void> {
  await page.locator('[data-f="all-relays"]').click();
  await page.locator('.relay-stats [data-f="open-relay"]').first().waitFor();
}

export async function openRelay(page: Page): Promise<void> {
  await openAllRelays(page);
  await page
    .locator('.relay-stats [data-f="open-relay"]')
    .filter({ hasText: 'nos.example.net' })
    .click();
  await page.waitForSelector('.view[data-kind="relay"]:visible .relayhead .rnips');
  await page.waitForSelector('.view[data-kind="relay"]:visible .note');
}
