import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';

type Touch = 'touchStart' | 'touchMove' | 'touchEnd';
type Point = { x: number; y: number; id: number };
type WebKitInput = {
  send(
    method: 'Input.dispatchTouchEvent',
    params: { type: Touch; touchPoints: Point[] },
  ): Promise<void>;
};

// The pinned Playwright WebKit exposes native touch moves via its page proxy.
// Its public touchscreen only offers tap.
export function touchInput(page: Page): WebKitInput {
  const { _connection: connection } = page as Page & {
    _connection: { toImpl(page: Page): { delegate: { _pageProxySession: WebKitInput } } };
  };
  return connection.toImpl(page).delegate._pageProxySession;
}

const home = '.view[data-kind="home"]';

export async function checkPhoneRail(page: Page) {
  const feed = page.locator(home);
  const rail = feed.locator('.time-rail:not(.plain):not([hidden])');
  const grip = rail.locator('.time-grip');
  await grip.waitFor();
  const box = await rail.boundingBox();
  assert.ok(box && box.width === 44);
  await rail.locator('.time-marks .time-year').first().waitFor();
  await rail.locator('.time-marks .time-month').first().waitFor();
  assert.ok(
    await rail.evaluate((el) => {
      const track = el.getBoundingClientRect();
      return [...el.querySelectorAll('.time-marks .time-label')].every((node) => {
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return (
          style.opacity === '1' &&
          style.fontSize === '10.5px' &&
          box.left >= track.left &&
          box.right === track.right - 16
        );
      });
    }),
  );
  const target = rail.locator('.time-grip-target');
  const [reach, pill] = [await target.boundingBox(), await grip.boundingBox()];
  assert.ok(reach && pill && reach.width === 48 && reach.height === 64 && reach.x <= pill.x - 20);
  assert.equal(await target.evaluate((el) => getComputedStyle(el).touchAction), 'none');
  const input = touchInput(page);
  const x = Math.round(reach.x + 2);
  const outside = Math.round(box.x - 80);
  const send = (type: Touch, y: number, at: number) =>
    input.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: [{ x: at, y: Math.round(y), id: 7 }],
    });
  const read = () =>
    feed.evaluate((el) => {
      const top = el.getBoundingClientRect().top;
      const row = Array.from(el.querySelectorAll<HTMLElement>('.list > .note')).find(
        (n) => n.getBoundingClientRect().bottom > top + 1,
      );
      const grip = el.querySelector('.time-grip')!.getBoundingClientRect();
      return { key: row?.dataset.key, y: grip.top + grip.height / 2, pageY: window.scrollY };
    });

  const homePosition = await read();
  assert.ok(homePosition.key && homePosition.y < box.y + 25);
  for (const share of [0.5, 0.99, 0.01]) {
    const before = await read();
    const y: number = box.y + box.height * share;
    await send('touchStart', before.y, x);
    await rail.and(page.locator('.held.touch')).waitFor();
    for (const step of [0.25, 0.5, 0.75, 1]) {
      const moveX = Math.round(x + (outside - x) * step);
      const moveY = before.y + (y - before.y) * step;
      await send('touchMove', moveY, moveX);
    }
    await page.waitForFunction(
      ({ home, y }) => {
        const grip = document.querySelector(`${home} .time-grip`)!.getBoundingClientRect();
        return Math.abs(grip.top + grip.height / 2 - y) < 24;
      },
      { home, y },
    );
    // Nothing floats beside a held grip (owner, 2026-12-05): the marks and the lens say where it is.
    assert.equal(await feed.locator('.scrub').count(), 0);
    await send('touchEnd', y, outside);
    await rail.and(page.locator('.held')).waitFor({ state: 'hidden' });
    // The jump lands when its rows arrive: the grip then stands at the place and the top row has changed.
    let after = await read();
    for (let tries = 0; tries < 100; tries++) {
      if (after.key && after.key !== before.key && Math.abs(after.y - y) < 45) break;
      await page.waitForTimeout(50);
      after = await read();
    }
    assert.ok(after.key && after.key !== before.key && Math.abs(after.y - y) < 45);
    assert.equal(after.pageY, homePosition.pageY);
    if (share < 0.02) assert.equal(after.key, homePosition.key);
  }
}
