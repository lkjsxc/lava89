// Waits for Home's time rail to count a second year (used by smoke-time-rail.ts).

import type { Page } from 'playwright-core';

// The preview can have one year before the fixture's historical page settles. Home pages older history from
// its visible end, so when earlier scenarios have filled the first window with today's notes the second year
// only arrives once the reader scrolls down: do that while the rail has an open end, then return to the top.
// This fails early once relay history is exhausted (no open end) and the counted rail still has one year, and
// fails anyway after three minutes.
export async function countedYears(page: Page, feed: string): Promise<void> {
  const read = () =>
    page.evaluate((feed) => {
      const rail = document.querySelector(`${feed} .time-rail`);
      return {
        counted: Boolean(rail && !rail.classList.contains('plain')),
        openEnd: Boolean(rail?.classList.contains('open-end')),
        years: [...(rail?.querySelectorAll('.time-year') ?? [])].map((y) => y.textContent ?? ''),
        notes: document.querySelectorAll(`${feed} .list > .note`).length,
      };
    }, feed);
  const scroll = (end: boolean) =>
    page.evaluate(
      ({ feed, end }) => {
        const view = document.querySelector<HTMLElement>(feed);
        const notes = view?.querySelectorAll('.list > .note');
        if (end) notes?.[notes.length - 1]?.scrollIntoView({ block: 'end' });
        else if (view) {
          notes?.[0]?.scrollIntoView({ block: 'start' });
          view.scrollTop = 0;
        }
      },
      { feed, end },
    );
  const start = Date.now();
  let settledSince = 0;
  let scrolled = false;
  for (;;) {
    const at = await read();
    if (at.counted && at.years.length >= 2) {
      if (scrolled) await scroll(false);
      await page.locator(`${feed} .time-rail:not(.plain) .time-year`).nth(1).waitFor();
      return;
    }
    const settled = at.counted && !at.openEnd;
    settledSince = settled ? settledSince || Date.now() : 0;
    const waited = Date.now() - start;
    if (at.counted && at.openEnd && waited > 2_000) {
      scrolled = true;
      await scroll(true);
    }
    if ((settledSince && Date.now() - settledSince > 10_000) || waited > 180_000)
      throw new Error(
        `Home rail has no second counted year after ${waited}ms: ${JSON.stringify(at)}`,
      );
    await page.waitForTimeout(500);
  }
}
