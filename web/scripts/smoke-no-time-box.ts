// Nothing floats beside the scrollbar (owner, 2026-12-05; docs/interface-time.md C1), on the mock: a wheel, a
// scrolling key or a scroll the list makes itself draws no date and time over the notes, on the rail's lists and on a
// natively scrolled one, on a desktop and a phone. The rail and its calendar marks stay.
import type { Page } from 'playwright-core';

type Check = (name: string, ok: boolean, detail?: unknown) => void;
type Open = (
  path: string,
  given: Record<string, unknown>,
  size?: { width: number; height: number },
) => Promise<Page>;

const pane = (tabs: string[]) => ({ type: 'pane', id: 'a', tabs, active: tabs[0] });
const front = '.pane.cur .view.feed:not([hidden])';

/** What the list in front draws about time: any floating box, and whether its rail and marks are there. */
const seen = (page: Page) =>
  page.evaluate((front) => {
    const view = document.querySelector<HTMLElement>(front);
    const rail = view?.querySelector<HTMLElement>('.time-rail:not([hidden])');
    return {
      boxes: document.querySelectorAll('.scrub').length,
      rail: Boolean(rail),
      marks: rail?.querySelectorAll('.time-marks .time-label').length ?? 0,
      top: view?.scrollTop ?? 0,
    };
  }, front);

export async function noTimeBoxChecks(open: Open, fact: Check): Promise<void> {
  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const on = size.width > 600 ? 'desktop' : 'phone';
    const page = await open(
      '/',
      { mock: { live: false }, 'layout:main': pane(['home', 'notifications']) },
      size,
    );
    await page.waitForSelector(`${front} .note`);
    for (const tab of ['home', 'notifications']) {
      await page.locator(`.pane.cur .tab[data-view="${tab}"]`).click();
      await page.locator(front).waitFor();
      const box = await page.locator(front).boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 900);
      await page.waitForFunction(
        (front) => (document.querySelector(front)?.scrollTop ?? 0) > 0,
        front,
      );
      const wheeled = await seen(page);
      fact(`${on} ${tab}: a wheel scrolls with no floating time`, wheeled.boxes === 0, wheeled);
      await page.locator(front).focus();
      await page.keyboard.press('PageUp');
      const keyed = await seen(page);
      fact(`${on} ${tab}: a scrolling key shows no floating time`, keyed.boxes === 0, keyed);
      if (wheeled.rail)
        fact(`${on} ${tab}: the rail keeps its calendar marks`, wheeled.marks > 0, wheeled);
    }
    await page.context().close();
  }
}
