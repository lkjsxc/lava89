import { front, view, wishShot } from './smoke-wish-support.mjs';

async function waitForNotificationWindow(page, top, previous) {
  try {
    const ready = await page.waitForFunction(
      ({ top, previous }) => {
        const el = document.querySelector('.pane.cur .view[data-kind="notifications"]');
        const sub = Object.keys(window.wish.sources).findLast(
          (key) => window.wish.sources[key] === 'notifications',
        );
        const requested = window.wish.windows[sub];
        if (!el || !requested || (window.wish.rowsSeen[sub] ?? 0) <= requested.rowsSeen)
          return false;
        if (!top) return el.scrollTop >= 39 && Boolean(requested.anchor?.key);
        if (requested.anchor !== 'top' || el.scrollTop >= 8 || !el.querySelector('.fresh')?.hidden)
          return false;
        const first = el.querySelector('.list > [data-key]:not([data-key^="day:"])');
        return Boolean(first?.dataset.key && first.dataset.key !== previous);
      },
      { top, previous },
      { timeout: 6000 },
    );
    await ready.dispose();
    return true;
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    return false;
  }
}

export async function wishNotifications({ page, real, events, width, fact, engine }) {
  await front(page, 'notifications');
  await page
    .locator(`${view('notifications')} .list > *`)
    .first()
    .waitFor();
  // The mock can fit all eight grouped rows on a tall desktop. This check
  // exercises scroll retention, so make overflow an explicit test precondition.
  await page.locator(view('notifications')).evaluate((el) => {
    if (el.scrollHeight <= el.clientHeight + 40) el.style.maxBlockSize = '560px';
  });
  await page.waitForFunction((selector) => {
    const el = document.querySelector(selector.replace(':visible', ''));
    return (
      el && el.querySelector('.list').children.length >= 8 && el.scrollHeight > el.clientHeight + 40
    );
  }, view('notifications'));
  await page.waitForFunction(() => {
    const sub = Object.keys(window.wish.sources).find(
      (key) => window.wish.sources[key] === 'notifications',
    );
    const rows = window.wish.messages.findLast((m) => m.t === 'rows' && m.sub === sub);
    return rows?.atBottom === true;
  });
  const scrollAway = async () => {
    await page.locator(view('notifications')).evaluate((el) => {
      el.scrollTop = Math.min(180, el.scrollHeight - el.clientHeight);
    });
    return waitForNotificationWindow(page, false);
  };
  fact('6 starts with a genuinely scrolled notification list', await scrollAway());
  const place = await page
    .locator(`${view('notifications')} .list > *`)
    .last()
    .evaluate((el) => ({ key: el.dataset.key, y: el.getBoundingClientRect().top }));
  if (real) await events({ kind: 'notifications', width });
  await page.locator(`${view('notifications')} .fresh:not([hidden])`).waitFor({ timeout: 20000 });
  fact(
    '6 grouped arrivals count once',
    (await page.locator(`${view('notifications')} .fresh`).innerText()).trim() === '1 new',
  );
  const hold = await page
    .locator(`${view('notifications')} [data-key="${place.key}"]`)
    .evaluate((el) => el.getBoundingClientRect().top);
  fact('6 arrivals hold the reading position', Math.abs(hold - place.y) <= 1);
  await wishShot(page, 6, engine, width);
  await page.locator(`${view('notifications')} .fresh`).click();
  // The pill hides immediately. Wait until the top window answers before
  // scrolling away again, so its arrival cannot reset the second scroll.
  fact('6 pill returns to top and clears', await waitForNotificationWindow(page, true));

  if (width === 1440) {
    if (!(await scrollAway())) throw new Error('The second held notification window did not open');
    const head = await page
      .locator(`${view('notifications')} .list > [data-key]:not([data-key^="day:"])`)
      .first()
      .getAttribute('data-key');
    if (real) {
      // This batch must sort above the held anchor. Same-second ids can instead
      // sort below it, where no new-row pill is expected.
      const latest = await page.evaluate(() => {
        const sub = Object.keys(window.wish.sources).find(
          (key) => window.wish.sources[key] === 'notifications',
        );
        return window.wish.messages.findLast((m) => m.t === 'rows' && m.sub === sub).rows[0].at;
      });
      await page.waitForFunction((at) => Date.now() >= at + 1000, latest);
      await events({ kind: 'notifications', width });
    }
    await page.locator(`${view('notifications')} .fresh:not([hidden])`).waitFor({ timeout: 20000 });
    await page.locator(view('notifications')).evaluate((el) => {
      el.scrollTop = 0;
    });
    fact(
      '6 scrolling to the top shows arrivals and clears the count without a press',
      await waitForNotificationWindow(page, true, head),
    );
  }
}
