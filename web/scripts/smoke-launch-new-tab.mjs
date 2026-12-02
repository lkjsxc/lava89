import assert from 'node:assert/strict';
import { bech32 } from './smoke-visitors.mjs';

const ref = bech32('nevent', `0020${'ab'.repeat(32)}`);
const threadPath = `/n/${ref}`;
const layout = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('lkjstr:layout:main')));
const tabs = (page) =>
  page
    .locator('.wm .tab[data-view]')
    .evaluateAll((nodes) => nodes.map((node) => node.dataset.view));
const ofKind = (ids, kind) => ids.filter((id) => id.split('~')[0] === kind);
const state = (page, id) =>
  page.evaluate((id) => JSON.parse(localStorage.getItem(`lkjstr:view:main1:${id}`)), id);

async function expectTabs(page, kind, expected) {
  assert.deepEqual(ofKind(await tabs(page), kind), expected);
  // The layout store debounces local writes for 400 ms.
  await page.waitForFunction(
    ({ kind, expected }) => {
      const saved = JSON.parse(localStorage.getItem('lkjstr:layout:main'));
      const ids = (node) => (node.type === 'pane' ? node.tabs : node.children.flatMap(ids));
      return (
        JSON.stringify(ids(saved).filter((id) => id.split('~')[0] === kind)) ===
        JSON.stringify(expected)
      );
    },
    { kind, expected },
  );
}

async function pushOpen(page, path) {
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const worker = page
    .context()
    .serviceWorkers()
    .find((w) => w.url().endsWith('/sw.js'));
  assert.ok(worker, 'no active shell worker');
  const ack = await worker.evaluate(async (path) => {
    const [client] = await self.clients.matchAll({ type: 'window' });
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      const finish = (ack) => {
        clearTimeout(timer);
        channel.port1.close();
        channel.port2.close();
        resolve(ack);
      };
      const timer = setTimeout(() => finish(false), 1000);
      channel.port1.onmessage = ({ data }) => finish(data);
      client.postMessage({ k: 'lkjstr-push-open', path }, [channel.port2]);
    });
  }, path);
  assert.equal(ack, true, 'page did not acknowledge the active worker');
}

export async function checkLaunchNewTab({
  device,
  base,
  reqs,
  closes,
  writes,
  wait,
  width,
  remote,
}) {
  const launch = async (page, path) => {
    await page.goto(base + path);
    await page.waitForURL(`${base}/`);
  };
  const setUrl = (page, path, add = false) =>
    page.evaluate(({ path, add }) => history[add ? 'pushState' : 'replaceState'](null, '', path), {
      path,
      add,
    });
  const navType = (page) => page.evaluate(() => performance.getEntriesByType('navigation')[0].type);
  const threads = ['thread', 'thread~2', 'thread~3'];

  const replay = await device(width, 'replay', false);
  await replay.waitForFunction(async () => {
    const registration = await navigator.serviceWorker.getRegistration('/');
    return registration?.active?.state === 'activated';
  });
  await launch(replay, threadPath);
  await expectTabs(replay, 'thread', threads.slice(0, 1));
  for (let i = 0; i < 3; i++) {
    if (i === 1) await setUrl(replay, threadPath);
    await replay.reload();
    await replay.waitForURL(`${base}/`);
    await replay.locator('.acct:not(.out)').waitFor();
    assert.equal(await navType(replay), 'reload');
    await expectTabs(replay, 'thread', threads.slice(0, 1));
  }

  // A same-document history entry must not dispatch a new launch on popstate.
  await setUrl(replay, threadPath, true);
  await replay.goBack();
  await replay.waitForURL(`${base}/`);
  await replay.goForward();
  await replay.waitForURL(base + threadPath);
  // Allow any mistakenly dispatched Worker check and local layout write to finish.
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(replay.url(), base + threadPath);
  await expectTabs(replay, 'thread', threads.slice(0, 1));

  // With the cache disabled, back and forward each boot a new document.
  await replay.goto(base);
  await replay.goBack();
  await replay.waitForURL(`${base}/`);
  await replay.locator('.acct:not(.out)').waitFor();
  assert.equal(await navType(replay), 'back_forward');
  await expectTabs(replay, 'thread', threads.slice(0, 1));
  await replay.goForward();
  await replay.locator('.acct:not(.out)').waitFor();
  assert.equal(await navType(replay), 'back_forward');
  await expectTabs(replay, 'thread', threads.slice(0, 1));

  for (let n = 2; n <= 3; n++) {
    await launch(replay, threadPath);
    await expectTabs(replay, 'thread', threads.slice(0, n));
  }
  for (const id of threads) assert.equal((await state(replay, id)).ref, ref);

  await launch(replay, '/share?text=first-draft');
  const share = '/share?text=second-draft';
  await launch(replay, share);
  const drafts = ['compose', 'compose~2'];
  await expectTabs(replay, 'compose', drafts);
  await setUrl(replay, share);
  await replay.reload();
  await replay.waitForURL(`${base}/`);
  await replay.locator('.acct:not(.out)').waitFor();
  await expectTabs(replay, 'compose', drafts);
  assert.equal((await state(replay, drafts[0])).text, 'first-draft');
  assert.equal((await state(replay, drafts[1])).text, 'second-draft');
  for (const id of ['notifications', 'notifications~2']) {
    await pushOpen(replay, '/notifications');
    await replay.locator(`.tab.active[data-view="${id}"]`).waitFor();
  }
  await expectTabs(replay, 'notifications', ['notifications', 'notifications~2']);
  await replay.context().close();

  const sender = await device(width, 'sender');
  const adopter = await device(width, 'adopter', true, 'extension');
  const racing = await device(width, 'racing', true, 'extension');
  await wait(() => closes.length === 3, 'initial layout reads did not close');

  const tag = `lava89:wm:${width === 390 ? 'phone' : 'wide'}`;
  const meta = (page) =>
    page.evaluate((tag) => {
      const key = Object.keys(localStorage).find(
        (key) => key.startsWith('lkjstr:sync:') && key.endsWith(tag),
      );
      return key ? JSON.parse(localStorage.getItem(key)) : null;
    }, tag);
  // Install before navigating: a native timeout already scheduled by the
  // launch cannot be advanced by a subsequently installed Playwright clock.
  await sender.clock.install();
  const beforeSender = reqs.length;
  await launch(sender, threadPath);
  await expectTabs(sender, 'thread', threads.slice(0, 1));
  await wait(
    () => reqs.length > beforeSender && closes.length === reqs.length,
    'sender launch read did not close',
  );
  assert.deepEqual(
    JSON.parse((await meta(sender)).pending).layouts[0],
    await layout(sender),
    'launch did not queue the changed layout',
  );
  assert.equal(writes.length, 0, 'launch published before the quiet interval');
  await sender.clock.fastForward(60_100);
  await wait(() => writes.length === 1, 'sender layout was not published');
  const published = remote(tag);
  assert.deepEqual(await layout(sender), published.layout);
  assert.notDeepEqual(await layout(adopter), published.layout);

  // Playwright replaces navigation timing with an empty list while its clock is installed.
  // Keep the real reload classification until the launch URL has been consumed.
  const beforeAdopter = reqs.length;
  await setUrl(adopter, threadPath);
  await adopter.reload();
  await adopter.waitForURL(`${base}/`);
  assert.equal(await navType(adopter), 'reload');
  await adopter.clock.install();
  await wait(
    () => reqs.length > beforeAdopter && closes.length === reqs.length,
    'adopter reload read did not close',
  );
  await adopter.waitForFunction(
    ({ tag, id }) =>
      Object.keys(localStorage).some(
        (key) =>
          key.endsWith(tag) &&
          JSON.parse(localStorage.getItem(key))?.id === id &&
          !JSON.parse(localStorage.getItem(key))?.pending,
      ),
    { tag, id: published.id },
  );
  await expectTabs(adopter, 'thread', threads.slice(0, 1));
  assert.deepEqual(await layout(adopter), published.layout);
  assert.equal((await meta(adopter)).pending, undefined, 'adoption or replay queued an echo');
  await adopter.clock.fastForward(60_100);
  assert.equal((await meta(adopter)).pending, undefined, 'reload queued a delayed echo');
  assert.equal(writes.length, 1, 'adoption or replay published an echo');

  assert.notDeepEqual(await layout(racing), published.layout);
  const before = reqs.length;
  await launch(racing, threadPath);
  await wait(
    () => reqs.length > before && closes.length === reqs.length,
    'launch read did not close',
  );
  await expectTabs(racing, 'thread', threads.slice(0, 2));
  assert.equal((await layout(racing)).id, published.layout.id, 'launch preempted remote adoption');
  assert.equal((await state(racing, 'thread~2')).ref, ref);
  console.log(
    `ok launch new tab ${width}px: three opens, three reloads, history, shares, worker click routing, sync adoption and launch`,
  );
}
