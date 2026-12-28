/** Opens New tab with its key. A field keeps the key to itself and a press does not wait for the page, so this waits
 * for the bar and leaves the field first, as a click on the bar would. */
export async function pressNewTab(page) {
  await page.locator('.bar [data-tab-search]').waitFor();
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Alt+Shift+N');
}
