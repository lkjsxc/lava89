import { setTimeout as delay } from 'node:timers/promises';

export async function gesture(page, view, kind, name) {
  const b = await view.boundingBox();
  const x = Math.round(b.x + b.width / 2), y = Math.round(b.y + b.height * .75);
  await page.mouse.move(x, y);
  if (kind === 'warm-wheel' || kind === 'paging-wheel') {
    const warm = kind === 'warm-wheel';
    const delta = await view.evaluate(e => Math.min(850, Math.floor((e.scrollHeight - e.clientHeight) / 10)));
    const starts = [], first = performance.now();
    for (let i = 0; i < 40; i++) {
      starts.push(performance.now() - first);
      await page.mouse.wheel(0, warm && Math.floor(i / 4) % 2 ? -delta : delta);
      await delay(20);
    }
    return { pulses: 40, delta, starts };
  }
  if (kind === 'touch') {
    const chromium = name === 'chromium';
    // Pinned Firefox Juggler exposes touch moves below the public tap-only Playwright API.
    const session = chromium ? await page.context().newCDPSession(page) : page._connection.toImpl(page).delegate._session;
    const send = (type, points) => session.send(chromium ? 'Input.dispatchTouchEvent' : 'Page.dispatchTouchEvent',
      { type, touchPoints: points, modifiers: 0 });
    try {
      for (let fling = 0; fling < 3; fling++) {
        await send('touchStart', [{ x, y }]);
        for (let i = 1; i <= 7; i++) {
          await send('touchMove', [{ x, y: Math.round(y - i * b.height / 14) }]);
          await delay(12);
        }
        await send('touchEnd', chromium ? [] : [{ x, y: Math.round(y - b.height / 2) }]);
        await delay(300);
      }
    } finally { if (chromium) await session.detach(); }
    return { flings: 3 };
  }
  let start, endY, scrollbarWidth;
  if (kind === 'time-rail') {
    const grip = await view.locator('.time-grip').boundingBox();
    const rail = await view.locator('.time-rail').boundingBox();
    start = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
    endY = rail.y + rail.height * .68;
  } else {
    // The thread view uses a native scrollbar. Global uses the time rail.
    const g = await view.evaluate(e => ({ client: e.clientHeight, scroll: e.scrollHeight, pos: e.scrollTop,
      width: e.offsetWidth - e.clientWidth, rail: e.classList.contains('has-time-rail') }));
    if (g.rail || g.scroll <= g.client) throw Error('Thread has no scrollable native track');
    scrollbarWidth = g.width;
    const thumb = Math.max(40, g.client * g.client / g.scroll);
    start = { x: b.x + b.width - (g.width || 14) / 2, y: b.y + thumb / 2 + g.pos / (g.scroll - g.client) * (g.client - thumb) };
    endY = b.y + b.height * .70;
  }
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  try {
    for (let i = 1; i <= 32; i++) {
      await page.mouse.move(start.x, start.y + (endY - start.y) * i / 32);
      await delay(15);
    }
  } finally { await page.mouse.up(); }
  return { steps: 32, start, endY, scrollbarWidth };
}
