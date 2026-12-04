import assert from 'node:assert/strict';

export const phone = process.argv.includes('--layout-phone');
export const width = phone ? 390 : 1440;
export const tag = `lava89:wm:${phone ? 'phone' : 'wide'}`;
export const pane = (id, ...tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
const line = (page) => page.locator('[data-entry="relaySync"] .syncline span');
export const synced = (page) =>
  page.waitForFunction(() =>
    document
      .querySelector('[data-entry="relaySync"] .syncline span')
      ?.textContent?.startsWith('Synced'),
  );
export const trace = (stage, details) => console.log(JSON.stringify({ width, stage, ...details }));
export const revision = (event) => ({ id: event.id.slice(0, 12), at: event.created_at });
export const saved = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('lkjstr:layout:main')));
export async function pointer(page) {
  const cdp = phone ? await page.context().newCDPSession(page) : undefined;
  const touch = (type, ...touchPoints) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  return {
    async start(p) {
      if (cdp) await touch('touchStart', p);
      else {
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
      }
    },
    move: (p) => (cdp ? touch('touchMove', p) : page.mouse.move(p.x, p.y)),
    end: () => (cdp ? touch('touchEnd') : page.mouse.up()),
    cancel: () => touch('touchCancel'),
    detach: () => cdp?.detach(),
  };
}

export function wmFixture({ device, wake, wait, reqs, closes, relay }, initial) {
  const start = async (name, on, layout = initial) => {
    const page = await device(width, name, on, 'local', true, 'light', layout);
    await page.clock.install();
    if (on) await synced(page);
    else
      await page.waitForFunction(
        () => document.querySelector('[data-entry="relaySync"] input')?.disabled === false,
      );
    return page;
  };
  const beginRead = async (page) => {
    let deliver;
    const count = reqs.length;
    relay.nextRead = (send) => {
      deliver = send;
    };
    await wake(page, true);
    await wait(() => !!deliver, 'missing finite read');
    assert.equal(await line(page).textContent(), 'Syncing…');
    return async (events) => {
      deliver(events);
      await wait(() => closes.length === count + 1, 'read did not close');
      await synced(page);
      trace('relay delivered', { revisions: events.map(revision) });
    };
  };
  return { start, beginRead };
}
