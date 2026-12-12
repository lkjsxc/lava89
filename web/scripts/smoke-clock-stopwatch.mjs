// Stopwatch laps in the actual Clock (Post 239228), run after the two-client timer sync: laps recorded in the
// sandboxed Clock on one device are saved under their own shared key beside the unchanged timers, published in one
// coalesced sync write, shown with the same rows on the second device, and kept there across a native-storage reload.
import assert from 'node:assert/strict';

const sandbox = (page) =>
  page.frameLocator('iframe.napplet-frame:visible').frameLocator('iframe[sandbox="allow-scripts"]');
const rows = (frame) =>
  frame
    .locator('#laps .lap:not(.head)')
    .evaluateAll((list) => list.map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Storage reads cross the NAP bridge, so this poll awaits each check (10 s at most).
async function until(check, message) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await pause(100);
  }
  throw Error(message);
}

export async function checkStopwatchSync(
  { a, b, writes, wait, wake, storage, timerValue },
  errors,
) {
  const source = sandbox(a);
  const target = sandbox(b);
  const before = writes.length;
  await source.locator('#tabS').click();
  await source.locator('#pS').waitFor();
  assert.equal(
    await source.locator('#swL').isDisabled(),
    true,
    'Lap waits for a running stopwatch',
  );
  await source.locator('#swGo').click();
  // The frame's clock moves in real time here; each lap only needs to be measurably later than the last.
  for (let i = 0; i < 3; i++) {
    await pause(250);
    await source.locator('#swL').click();
  }
  await pause(150);
  await source.locator('#swGo').click();
  await source.locator('#swL', { hasText: 'Reset' }).waitFor();
  let raw;
  await until(async () => {
    raw = await storage(a, 'getItem', 'stopwatch');
    const value = raw && JSON.parse(raw);
    return value?.laps.length === 3 && value.at === 0;
  }, 'Clock did not save three laps and a stopped stopwatch');
  const saved = JSON.parse(raw);
  assert.ok(
    saved.laps.every((x, i) => x > (saved.laps[i - 1] ?? 0)),
    'laps increase',
  );
  assert.ok(saved.acc > saved.laps[2], 'the stopped time is after the last lap');
  assert.equal(await storage(a, 'getItem', 'timer'), timerValue, 'timers and alarms are unchanged');
  const shown = await rows(source);
  assert.equal(shown.length, 4, 'three laps and the unfinished fourth');
  assert.match(shown[0], /^Lap 4 /);

  // The Worker admits one write per record each 60 s of its own real time (engine/sync.rs INTERVAL), and the timer
  // record went out moments ago. The page clock cannot move Worker time, so the quiet interval is fast-forwarded on the
  // page and repeated, as the client reschedules after a rate-limited reply, until the real interval has passed.
  const started = Date.now();
  while (writes.length === before && Date.now() - started < 100_000) {
    await a.clock.fastForward(60_100);
    await pause(5000);
  }
  await wait(() => writes.length === before + 1, 'Clock did not publish the laps in one EVENT');
  assert.deepEqual(writes.at(-1).tags, [['d', 'lava89:napplet:clock']]);
  assert.ok(!writes.at(-1).content.includes('laps'), 'the record is encrypted');

  await wake(b, true);
  await until(
    async () => (await storage(b, 'getItem', 'stopwatch')) === raw,
    'second device did not receive laps',
  );
  assert.equal(await storage(b, 'getItem', 'timer'), timerValue);
  await target
    .locator('body')
    .evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await target.locator('#tabS').click();
  await target.locator('#laps .lap[data-lap="3"]').waitFor({ timeout: 5000 });
  assert.deepEqual(await rows(target), shown, 'the second device shows the same laps');

  await b.reload();
  await target.locator('#app').waitFor();
  await target.locator('#tabS').click();
  await target.locator('#laps .lap[data-lap="3"]').waitFor({ timeout: 5000 });
  assert.deepEqual(await rows(target), shown, 'laps survive a native-storage reload');
  assert.equal(writes.length, before + 1, 'receiving the laps echoed a write');
  assert.deepEqual(errors, [], errors.join('\n'));
  console.log(
    'ok Clock stopwatch laps in the sandbox: saved beside timers, synced to a second client, kept on reload',
  );
}
