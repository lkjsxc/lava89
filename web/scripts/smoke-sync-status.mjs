// Settings shows the truth about private sync: the status line under the switch (synced, syncing, denied with Retry,
// no write relays with the way to the relay list, a failed pass with Retry) and nothing at all while off.
// --shots=DIR also writes DIR/<state>-<width>-<scheme>.png and DIR/sheet.png.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const arg = process.argv.find((a) => a.startsWith('--shots='))?.slice(8);
const calls = (page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem('sync-fixture-calls') ?? '{}'));
const entry = '[data-entry="relaySync"]';
const lineOf = (page) => page.locator(`${entry} .syncline`);
const tab = (page, name) => page.locator(`.tab[data-view="${name}"]`).click();
const text = async (page) =>
  (await lineOf(page).isVisible()) ? await lineOf(page).innerText() : '';
const showing = (page, pattern) =>
  page.waitForFunction(
    ({ entry, source }) => {
      const el = document.querySelector(`${entry} .syncline`);
      return el && !el.hidden && new RegExp(source).test(el.innerText);
    },
    { entry, source: pattern.source },
  );
const heights = new Map();
const seeds = ['bookmarks', 'home', 'global', 'bookmarks'];
let round = 0;
async function open(page, width, state) {
  await tab(page, 'settings');
  await page.locator('.view[data-kind="settings"]:visible .ssearch input').fill('window layout');
  await page.locator(`${entry}:visible`).waitFor();
  const box = await page.locator(entry).boundingBox();
  const key = `${width}`;
  if (state !== 'off')
    heights.set(key, new Set([...(heights.get(key) ?? []), Math.round(box.height)]));
}
async function shot(page, state, width, scheme) {
  if (!arg) return;
  mkdirSync(arg, { recursive: true });
  await page.locator(entry).scrollIntoViewIfNeeded();
  await page.screenshot({
    path: `${arg}/${state}-${width}-${scheme}.png`,
    clip: { x: 0, y: 0, width, height: 520 },
  });
}

export async function checkSyncStatus(
  { device, reqs, closes, writes, syncTraffic, hold, wait, wake },
  browser,
) {
  const states = ['syncing', 'synced', 'error', 'denied', 'no-relays', 'off'];
  for (const width of [390, 1440]) {
    for (const scheme of ['light', 'dark']) {
      const mark = `${width}-${scheme}`;
      // Synced after a sync; a pass that never finishes reads as syncing, then as a failure with Retry.
      const a = await device(width, `a-${mark}`, true, 'local', true, scheme);
      await wait(() => closes.length >= 1, 'first read');
      await open(a, width, 'synced');
      await showing(a, /^Synced/);
      assert.equal(await a.locator(`${entry} .syncline`).getAttribute('role'), 'status');
      assert.equal(await a.locator(`${entry} .syncline button`).isVisible(), false);
      await shot(a, 'synced', width, scheme);
      // Seed a record for the extension device to read.
      await a.clock.install();
      for (const name of ['global', 'bookmarks', 'home']) await tab(a, name);
      await tab(a, seeds[round++ % seeds.length]); // a layout that differs from the one saved before
      const sent = writes.length;
      await a.clock.fastForward(60_100);
      await wait(() => writes.length === sent + 1, 'seed record');
      await open(a, width, 'synced');
      hold.on = true;
      await wake(a, true);
      await showing(a, /^Syncing/);
      await shot(a, 'syncing', width, scheme);
      await a.clock.fastForward(26_000);
      await showing(a, /did not finish/);
      await open(a, width, 'error');
      await shot(a, 'error', width, scheme);
      hold.on = false;
      const before = reqs.length;
      await a.locator(`${entry} .syncline button`).click();
      await wait(() => reqs.length === before + 1, 'retry makes one new read');
      await showing(a, /^Synced/);
      assert.equal(reqs.length, before + 1, 'one retry, one attempt');
      // The signer declines: Retry makes exactly one new attempt, which the signer declines again.
      const d = await device(width, `d-${mark}`, true, 'denied', true, scheme);
      await open(d, width, 'denied');
      await showing(d, /signer declined/);
      assert.equal(await d.locator(`${entry} .syncline button`).innerText(), 'Retry');
      await shot(d, 'denied', width, scheme);
      const readsBefore = reqs.length;
      const decrypts = (await calls(d)).decrypt;
      await d.locator(`${entry} .syncline button`).click();
      await wait(() => reqs.length === readsBefore + 1, 'denied retry makes one read');
      await showing(d, /signer declined/);
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.equal(reqs.length, readsBefore + 1, 'denied retry made more than one attempt');
      assert.equal((await calls(d)).decrypt, decrypts + 1, 'one decrypt per attempt');

      // No write relay: reads work, the layout has nowhere to go; the line leads to the relay list.
      const n = await device(width, `n-${mark}`, true, 'local', false, scheme);
      await wait(() => closes.length >= 1, 'read-only relay read');
      await n.clock.install();
      for (const name of ['global', 'bookmarks']) await tab(n, name);
      await n.clock.fastForward(60_100);
      await open(n, width, 'no-relays');
      await showing(n, /No write relay/);
      assert.equal(await n.locator(`${entry} .syncline button`).innerText(), 'Relay list');
      await shot(n, 'no-relays', width, scheme);
      await n.locator(`${entry} .syncline button`).click();
      const relayList = n.locator('[data-entry="set.relayList"]:visible');
      await relayList.waitFor();
      assert.ok(await relayList.isVisible(), 'relay list shown');
      assert.equal(
        await n.locator('.view[data-kind="settings"]:visible .ssearch input').inputValue(),
        '',
      );

      // Off: no line, no signer call, no sync traffic.
      const o = await device(width, `o-${mark}`, false, 'extension', true, scheme);
      const trafficBefore = syncTraffic.length;
      await open(o, width, 'off');
      await o.waitForFunction(
        () => document.querySelector('[data-entry="relaySync"] input')?.disabled === false,
      );
      assert.equal(await lineOf(o).isVisible(), false, 'no status line while off');
      assert.equal(await text(o), '');
      await shot(o, 'off', width, scheme);
      await o.clock.install();
      await wake(o, true);
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert.equal(syncTraffic.length, trafficBefore, 'off sent sync traffic');
      assert.deepEqual(await calls(o), { getPublicKey: 1 }, 'off called the signer');
    }
    assert.equal(
      heights.get(`${width}`).size,
      1,
      `entry height moved between states at ${width}: ${[...heights.get(`${width}`)]}`,
    );
  }
  if (arg) await sheet(browser);
  console.log(
    'ok sync status: synced, syncing, failed pass, denied, no write relays; Retry one attempt; off silent; height steady',
  );
  return states;

  async function sheet(browser) {
    const files = (state) =>
      [
        [390, 'light'],
        [390, 'dark'],
        [1440, 'light'],
        [1440, 'dark'],
      ].map(([w, s]) => {
        const data = readFileSync(`${arg}/${state}-${w}-${s}.png`).toString('base64');
        return `<td><div>${w} ${s}</div><img src="data:image/png;base64,${data}"></td>`;
      });
    const rows = states.map((s) => `<tr><th>${s}</th>${files(s).join('')}</tr>`).join('');
    const page = await browser.newPage({ viewport: { width: 3600, height: 800 } });
    await page.setContent(
      `<style>body{font:13px sans-serif;margin:8px;background:#888}td,th{vertical-align:top;padding:6px;border:1px solid #666}img{display:block;border:1px solid #666}</style><table>${rows}</table>`,
    );
    await page.screenshot({ path: `${arg}/sheet.png`, fullPage: true });
    await page.close();
    writeFileSync(`${arg}/.done`, '');
  }
}
