import assert from 'node:assert/strict';
import { bech32 } from './smoke-visitors.mjs';

const baseline = process.argv.includes('--launch-baseline');
const ref = (byte) => bech32('nevent', `0020${byte.repeat(32)}`);
const selected = process.argv.find((arg) => arg.startsWith('--launch-kind='))?.split('=')[1];
const routes = [
  [`/n/${ref('ab')}`, 'thread'],
  ['/notifications', 'notifications'],
  ['/share?text=launch-fixture', 'compose'],
];
const count = (page, kind) =>
  page.locator(`.tab[data-view="${kind}"], .tab[data-view^="${kind}~"]`).count();
const stored = (page, kind) =>
  page.evaluate((kind) => {
    const tree = JSON.parse(localStorage.getItem('lkjstr:layout:main'));
    const tabs = (node) => (node.type === 'pane' ? node.tabs : node.children.flatMap(tabs));
    return tabs(tree).filter((id) => id.split('~')[0] === kind).length;
  }, kind);
const settle = (page) => page.clock.runFor(600);
const layout = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('lkjstr:layout:main')));
const pending = (page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.endsWith(':lava89:wm:wide'))
      .some((k) => JSON.parse(localStorage.getItem(k)).pending),
  );
const localState = (page, kind) =>
  page.evaluate((kind) => {
    const tab = document.querySelector(
      `.tab.active[data-view="${kind}"], .tab.active[data-view^="${kind}~"]`,
    )?.dataset.view;
    return JSON.parse(localStorage.getItem(`lkjstr:view:main1:${tab}`) ?? '{}');
  }, kind);

export async function checkLaunchTabs({ device, base, reqs, closes, writes, wait, remote }) {
  assert.ok(
    routes.some(([, kind]) => kind === selected),
    'select --launch-kind=thread|compose|notifications',
  );
  const a = await device(1440, 'launch-local');
  const b = await device(1440, 'launch-extension', true, 'extension');
  await wait(() => closes.length === 2, 'initial reads');
  await a.clock.install();
  await b.clock.install();
  const launch = async (page, path, kind) => {
    const before = reqs.length;
    await page.goto(base + path);
    await page.waitForURL(`${base}/`);
    await wait(
      () => reqs.length > before && closes.length === reqs.length,
      `launch read: ${kind} reqs=${reqs.length} closes=${closes.length} before=${before}`,
    );
    await settle(page);
    const visible = await count(page, kind);
    assert.equal(await stored(page, kind), visible, 'persisted layout differs from DOM');
    return visible;
  };
  const report = [];
  for (const [path, kind] of routes.filter(([, kind]) => selected === kind)) {
    const first = [];
    const second = [];
    const before = writes.length;
    for (let i = 0; i < 5; i++) first.push(await launch(a, path, kind));
    await a.clock.fastForward(60_100);
    await wait(() => writes.length > before, 'first launch layout not published');
    const published = writes.length;
    const publishedLayout = remote();
    assert.deepEqual(publishedLayout, await layout(a), 'published layout differs from local');

    for (let i = 0; i < 5; i++) second.push(await launch(b, path, kind));
    if (!baseline) {
      assert.deepEqual(
        await layout(b),
        publishedLayout,
        'second device did not adopt the relay layout',
      );
      assert.deepEqual(remote(), publishedLayout);
      assert.equal(await pending(b), false, 'unchanged launch queued a sync write');
      if (kind === 'thread') assert.equal((await localState(b, kind)).ref, ref('ab'));
      if (kind === 'compose') assert.equal((await localState(b, kind)).text, 'launch-fixture');
    }
    await b.clock.fastForward(60_100);
    await settle(b);
    const echoes = writes.length - published;
    report.push({ kind, first, second, echoes });
    console.log(JSON.stringify(report.at(-1)));
    if (!baseline) {
      assert.deepEqual(first, [1, 1, 1, 1, 1]);
      assert.deepEqual(second, first);
      assert.equal(echoes, 0, 'unchanged launch echoed an EVENT');
    }
  }
  if (baseline) return;
  if (selected === 'compose') {
    assert.equal(await launch(a, '/share?text=other-fixture', 'compose'), 2, 'distinct share');
    assert.equal(
      await launch(a, '/share?text=launch-fixture', 'compose'),
      2,
      'original draft reused',
    );
    assert.equal((await localState(a, 'compose')).text, 'launch-fixture');
    return;
  }
  if (selected === 'notifications') {
    assert.equal(await launch(a, '/messages', 'messages'), 1);
    assert.equal(await launch(a, '/messages', 'messages'), 1);
    assert.equal(await launch(a, '/post', 'compose'), 1);
    assert.equal(await launch(a, '/post', 'compose'), 1);
    return;
  }
  assert.equal(await launch(a, `/n/${ref('cd')}`, 'thread'), 2, 'distinct reference');
  assert.equal(await launch(a, `/n/${ref('ab')}`, 'thread'), 2, 'original reference reused');
  const before = await count(a, 'thread');
  await a.locator('.pane').first().getByTitle('Tile menu', { exact: true }).click();
  await a.locator('.menu button', { hasText: /^New tab/ }).click();
  await a.locator('.view.launcher:visible > input').fill(ref('ab'));
  await a.locator('.ncard').first().click();
  await a.waitForFunction(
    (before) =>
      document.querySelectorAll('.tab[data-view="thread"], .tab[data-view^="thread~"]').length ===
      before + 1,
    before,
  );
  console.log(
    'ok launch tabs: five launches per path on local and extension, no echo, distinct targets and in-app open',
  );
}
