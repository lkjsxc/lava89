// Two independent, disposable browser profiles share a fresh loopback record store.
import assert from 'node:assert/strict';

const layout = {
  type: 'pane',
  id: 'work',
  tabs: ['global', 'bookmarks', 'home'],
  active: 'global',
};
const tab = (page, name) => page.locator(`.tab[data-view="${name}"]`);
const meta = (page) =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.endsWith(':lava89:wm:wide'));
    return JSON.parse(localStorage.getItem(key) ?? '{}');
  });
const hidden = (page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
const state = (page) =>
  page.evaluate(() => ({
    at: Date.now(),
    visibility: document.visibilityState,
    workspace: localStorage.getItem('lkjstr:layout:main:spaces'),
    layout: JSON.parse(localStorage.getItem('lkjstr:layout:main') ?? 'null'),
    active: [...document.querySelectorAll('.tab.active')].map((el) => el.dataset.view),
    scroll: [...document.querySelectorAll('.wm .body, .wm .view')].map((el) => ({
      kind: el.dataset.kind,
      top: el.scrollTop,
    })),
  }));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function checkIdlePeer({
  device,
  wait,
  wake,
  reqs,
  closes,
  writes,
  records,
  traffic,
  relay,
  mode,
}) {
  assert.ok(['visible', 'hidden', 'hidden-read'].includes(mode));
  const held = mode === 'hidden-read';
  const b = await device(1440, 'active', true, 'local', true, 'light', layout);
  await wait(() => reqs.length === 1 && closes.length === 1, 'active initial read');
  let deliver;
  if (held)
    relay.nextRead = (send) => {
      deliver = send;
    };
  const a = await device(1440, 'idle', true, 'local', true, 'light', layout);
  await wait(
    () => reqs.length === 2 && (held ? !!deliver : closes.length === 2),
    'idle initial read',
  );
  const trace = async (stage) => {
    console.log(
      JSON.stringify({
        stage,
        mode,
        at: Date.now(),
        idle: await state(a),
        active: await state(b),
        reads: reqs.length,
        closes: closes.length,
        writes: writes.map((e) => e.created_at),
        winner: records.get('lava89:wm:wide')?.created_at,
        traffic: traffic.splice(0),
      }),
    );
  };
  await a.clock.install({ time: Date.now() - 90_000 });
  await b.clock.install({ time: Date.now() - 75_000 });
  await trace('initial');
  // Older structural edit is debounced. The idle page's timers can run late.
  await tab(a, 'bookmarks').click({ button: 'middle' });
  assert.ok((await meta(a)).pending, 'idle close was not staged');
  if (held) await hidden(a);
  // Newer deliberate structural edit on the other device.
  await tab(b, 'home').click({ button: 'middle' });
  await tab(b, 'home').waitFor({ state: 'detached' });
  assert.ok((await meta(b)).pending, 'active close was not staged');
  await b.clock.fastForward(60_100);
  await wait(() => writes.length === 1, 'active layout did not publish');
  await b.waitForFunction(() => {
    const key = Object.keys(localStorage).find((k) => k.endsWith(':lava89:wm:wide'));
    return (
      JSON.parse(localStorage.getItem(key) ?? '{}').id &&
      !JSON.parse(localStorage.getItem(key) ?? '{}').pending
    );
  });
  await trace('active committed');
  // Ensure the old implementation signs the delayed publication in a later second.
  await sleep(1250);
  if (held) {
    deliver([records.get('lava89:wm:wide')]);
    await wait(() => closes.length === 2, 'idle finite read did not close');
    await a.clock.runFor(1000);
    await a.clock.fastForward(60_100);
    await sleep(600);
  } else {
    if (mode === 'hidden') await hidden(a);
    else await a.clock.fastForward(60_100);
    await wait(() => writes.length === 2, 'idle delayed write missing');
  }
  await trace('idle publication');
  await wake(b, true);
  await wait(() => reqs.length === 3 && closes.length === 3, 'active resume finite read missing');
  await b.clock.runFor(600);
  await sleep(400);
  await trace('active resumed');
  assert.equal(await tab(b, 'home').count(), 0, 'idle peer resurrected a deliberately closed tab');
  assert.equal((await state(b)).active[0], 'global', 'idle peer changed active selection');
  assert.equal(writes.length, held ? 1 : 2, 'read echoed a write or stale pending edit');
  if (held)
    assert.equal((await meta(a)).pending, undefined, 'stale pending edit survived the read');
  console.log(`ok idle peer ${mode}: later intent preserved across delayed publication and resume`);
}
