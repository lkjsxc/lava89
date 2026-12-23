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
// The last gesture is journalled synchronously. Sync metadata follows independently.
export const lastEdit = (page) =>
  page.evaluate((tag) => {
    const key = Object.keys(localStorage).find(
      (key) => key.startsWith('lkjstr:wm:commit:') && key.endsWith(`:${tag}:tree`),
    );
    return key && JSON.parse(localStorage.getItem(key));
  }, tag);
export const committedTree = async (page) => {
  const edit = await lastEdit(page);
  return edit && JSON.parse(edit.pending).layouts[0];
};
export const meta = (page) =>
  page.evaluate((tag) => {
    const key = Object.keys(localStorage).find((key) => key.endsWith(`:${tag}`));
    return JSON.parse(key ? localStorage.getItem(key) : '{}');
  }, tag);
// The wire carries first-tab placeholders. Existing devices keep matching weights and selections.
export const wireTree = (tree) =>
  tree.type === 'pane'
    ? { ...tree, active: tree.tabs[0] }
    : { ...tree, children: tree.children.map(wireTree) };
// The competing moves keep these three pane IDs and their order.
export function adopted(remote, local) {
  assert.equal(remote.id, local.id);
  if (remote.type === 'pane')
    return {
      ...remote,
      active: remote.tabs.includes(local.active) ? local.active : remote.tabs[0],
    };
  return {
    ...remote,
    sizes: local.sizes,
    children: remote.children.map((child, i) => adopted(child, local.children[i])),
  };
}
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
    async move(p) {
      await (cdp ? touch('touchMove', p) : page.mouse.move(p.x, p.y));
      // The preview coalesces pointer moves until the next frame.
      await page.clock.runFor(32);
    },
    end: () => (cdp ? touch('touchEnd') : page.mouse.up()),
    cancel: () => touch('touchCancel'),
    detach: () => cdp?.detach(),
  };
}

export function wmFixture({ device, wake, wait, reqs, closes, relay }, initial) {
  const start = async (name, on, layout = initial, time) => {
    const page = await device(width, name, on, 'local', true, 'light', layout);
    await page.clock.install({ time });
    if (on) await synced(page);
    else
      await page.waitForFunction(
        () => document.querySelector('[data-entry="relaySync"] input')?.disabled === false,
      );
    return page;
  };
  const beginRead = async (page) => {
    let deliver;
    // A clock jump can cancel an earlier read before its CLOSE, so count closes from here.
    const closed = closes.length;
    const open = reqs.length - closed;
    if (open) trace('earlier reads cancelled', { open });
    relay.nextRead = (send) => {
      deliver = send;
    };
    await wake(page, true);
    await wait(() => !!deliver, 'missing finite read');
    assert.equal(await line(page).textContent(), 'Syncing…');
    // A held divider lets the relay close but defers reconciliation until release.
    return async (events, held = false) => {
      deliver(events);
      await wait(() => closes.length === closed + 1, 'read did not close');
      if (!held) await synced(page);
      trace('relay delivered', { revisions: events.map(revision) });
    };
  };
  return { start, beginRead };
}
