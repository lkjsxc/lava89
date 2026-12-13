import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

export async function checkRetryCases({
  run,
  baseline,
  sources,
  hintA,
  hintB,
  errors,
  wait,
  liveRead,
  recovery,
  fallback,
  missing,
  exhausted,
  corrupt,
  invalid,
  sandbox,
  closing,
  hiding,
  bootstrap,
  slow,
}) {
  // The real Worker reads signed manifests via WebSocket and artifact bodies via HTTP.
  await run(recovery, async ({ page, retry, proof, open }) => {
    await open();
    if (baseline) {
      await retry.waitFor({ timeout: 15000 });
      assert.deepEqual(recovery.hits, sources);
      await retry.click();
    }
    await proof.waitFor({ timeout: 15000 });
    assert.deepEqual(recovery.hits, [...sources, hintA]);
    assert.equal(await retry.count(), 0);
    assert.equal(await page.evaluate(() => window.nappletDeadlineCount()), 0);
  });
  console.log(
    `ok ${baseline ? 'baseline manual' : 'automatic'} artifact recovery: ${recovery.hits.length} requests`,
  );
  await run(missing, async ({ retry, proof, open }) => {
    await open();
    if (baseline) {
      await retry.waitFor({ timeout: 15000 });
      await retry.click();
    }
    await proof.waitFor({ timeout: 15000 });
    assert.ok(missing.reqs >= 2, `lookup requests: ${missing.reqs}`);
  });
  console.log(
    `ok ${baseline ? 'baseline manual' : 'automatic'} lookup recovery: ${missing.reqs} relay requests`,
  );
  await run(bootstrap, async ({ page, retry, proof, open }) => {
    let attempts = 0;
    await page.route('**/napplet-frame-*.html', async (route) => {
      if (++attempts === 1) {
        await delay(5500);
        await route.abort().catch(() => {});
      } else await route.continue();
    });
    await open();
    if (baseline) {
      await retry.waitFor({ timeout: 15000 });
      await retry.click();
    }
    await proof.waitFor({ timeout: 14000 });
    assert.equal(attempts, 2);
  });
  console.log(`ok ${baseline ? 'baseline manual' : 'automatic'} bootstrap recovery`);
  if (!baseline) {
    await run(fallback, async ({ proof, open }) => {
      await open();
      await proof.waitFor({ timeout: 15000 });
      assert.deepEqual(fallback.hits, [hintA, hintB]);
    });
    await run(exhausted, async ({ retry, proof, open }) => {
      const started = Date.now();
      await open();
      await retry.waitFor({ timeout: 14000 });
      assert.ok(Date.now() - started < 14000);
      assert.deepEqual(exhausted.hits, [...sources, ...sources, ...sources]);
      await delay(850);
      assert.equal(exhausted.hits.length, sources.length * 3);
      exhausted.policy = 'ok';
      await retry.click();
      await proof.waitFor({ timeout: 15000 });
    });
    for (const [item, fault, count] of [
      // strings-en.ts napplet.artifact-hash and napplet.manifest (reworded in 94ad125b5).
      [corrupt, /does not match what its author signed/i, sources.length],
      [invalid, /details are invalid/i, 0],
      [sandbox, /connection in advance/i, 1],
    ]) {
      await run(item, async ({ page, retry, open }) => {
        await open();
        await retry.waitFor({ timeout: 15000 });
        assert.match(await page.locator('.napplet-state').textContent(), fault);
        await delay(850);
        assert.equal(item.hits.length, count);
      });
    }
    for (const [item, hide] of [
      [closing, false],
      [hiding, true],
    ]) {
      await run(item, async ({ page, tile, ordinary, proof, open }) => {
        await open();
        await wait(() => item.stalls === 1, 'second attempt started');
        assert.equal(await page.evaluate(() => window.nappletDeadlineCount()), 1);
        const active = await tile.locator('.tab.active').getAttribute('data-view');
        if (hide) await tile.locator(`.tab[data-view="${ordinary}"]`).click();
        else await tile.locator('.tab.active button.x').click();
        await wait(() => item.aborts === 1, 'active retry request cancelled');
        const count = item.hits.length;
        await delay(1100);
        assert.equal(item.hits.length, count);
        assert.equal(await page.locator('iframe.napplet-frame').count(), 0);
        assert.equal(await page.evaluate(() => window.nappletDeadlineCount()), 0);
        assert.equal(liveRead(item), false);
        if (hide) {
          item.policy = 'ok';
          await tile.locator(`.tab[data-view="${active}"]`).click();
          await proof.waitFor({ timeout: 15000 });
          assert.equal(await page.evaluate(() => window.nappletDeadlineCount()), 0);
        }
      });
    }
    await run(slow, async ({ retry, open }) => {
      const start = Date.now();
      await open();
      await retry.waitFor({ timeout: 14000 });
      assert.ok(Date.now() - start < 14000);
      await wait(() => slow.stalls === slow.aborts, 'deadline cancelled all HTTP requests');
    });
    assert.deepEqual(errors, []);
    console.log(
      'ok napplet fallback, lookup, exhaustion, terminal failures, cancellation, bootstrap, deadline',
    );
  }
}
