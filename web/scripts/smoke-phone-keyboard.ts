import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';

/** Playwright's Linux WebKit has no iOS keyboard or focus zoom. Inject its viewport readings to cover each path. */
export async function checkKeyboardRecovery(page: Page) {
  const field = page.locator('.launcher input');
  const meta = page.locator('meta[name="viewport"]');
  const original = await meta.getAttribute('content');
  const fixture = await page.evaluateHandle(() => {
    const port = window.visualViewport;
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (!port || !viewport) throw new Error('Viewport unavailable');
    const width = port.width;
    const height = port.height;
    let scale = 1;
    let covered = 0;
    Object.defineProperties(port, {
      width: { configurable: true, get: () => width / scale },
      height: { configurable: true, get: () => (height - covered) / scale },
      scale: { configurable: true, get: () => scale },
    });
    const limited = () => viewport.content.includes('maximum-scale=1');
    return {
      // A WebView that honours the limit clamps any scale past it, then reports the new reading.
      resize(nextScale: number, nextCovered: number) {
        scale = limited() ? Math.min(nextScale, 1) : nextScale;
        covered = nextCovered;
        port.dispatchEvent(new Event('resize'));
      },
    };
  });
  const resize = (scale: number, covered = 0) =>
    fixture.evaluate((f, [scale, covered]) => f.resize(scale, covered), [scale, covered] as const);
  const content = () => meta.getAttribute('content');
  const scale = () => page.evaluate(() => visualViewport?.scale);
  const released = () =>
    page.waitForFunction(
      (content) =>
        document.querySelector('meta[name="viewport"]')?.getAttribute('content') === content,
      original,
      { timeout: 2000 },
    );

  // An edit at normal scale holds the limit, so a focus zoom cannot happen, and gives it back on blur.
  await field.focus();
  assert.equal(await content(), `${original}, maximum-scale=1`);
  await resize(1.25);
  assert.equal(await scale(), 1);
  await field.blur();
  await released();

  // Closing the keyboard with the field still focused gives the limit back too.
  await field.focus();
  await resize(1, 285);
  await page.waitForTimeout(150); // Allow the app to observe the stable open keyboard.
  assert.equal(await content(), `${original}, maximum-scale=1`);
  await resize(1);
  await released();
  assert.ok(await field.evaluate((el) => el === document.activeElement));
  await field.blur();

  // A touch on a field that does not end in an edit gives the limit back.
  await field.dispatchEvent('pointerdown', { bubbles: true });
  assert.equal(await content(), `${original}, maximum-scale=1`);
  await field.dispatchEvent('pointerup', { bubbles: true });
  await released();

  await resize(1.5); // A reader who starts editing while already zoomed keeps their zoom.
  await field.focus();
  assert.equal(await content(), original);
  await field.blur();
  await page.waitForTimeout(150);
  assert.equal(await content(), original);
  assert.equal(await scale(), 1.5);

  await resize(1);
  await field.focus();
  await field.dispatchEvent('gesturestart', { bubbles: true }); // A pinch while typing is the reader's.
  assert.equal(await content(), original);
  await resize(1.5);
  await field.blur();
  await page.waitForTimeout(150);
  assert.equal(await content(), original);
  assert.equal(await scale(), 1.5);
  await fixture.dispose();
}
