// Local-key confirmation is shared by the existing browser gates.
import type { Locator } from 'playwright-core';

export async function confirmLocalRemoval(box: Locator): Promise<void> {
  await box.locator('[data-f="remove-ack"]').check();
  await box.locator('[data-f="remove"]').click();
}
