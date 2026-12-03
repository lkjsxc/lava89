// Additional real Worker paths; hidden visibility is explicitly injected, not a native OS suspension.
import assert from 'node:assert/strict';

export async function extraSounds({
  page,
  ctx,
  tab,
  view,
  plays,
  reset,
  waitCount,
  note,
  sleep,
  account,
}) {
  const global = view(page, 'global');
  const settings = view(page, 'settings');
  await sleep(2100);
  await reset(page);
  await tab(page, 'global').click();
  await page.reload();
  await global.locator('.note').first().waitFor();
  await sleep(1400);
  const silent = note('before gesture');
  await global.getByText(silent, { exact: true }).first().waitFor();
  await sleep(500);
  assert.deepEqual(await plays(page), []);
  await tab(page, 'global').click();
  await page.waitForFunction(() => globalThis.soundDecoded === 3);
  const after = note('after gesture');
  await global.getByText(after, { exact: true }).first().waitFor();
  await waitCount(page, 1);
  assert.equal((await plays(page))[0].kind, 'bubble');
  await sleep(2100);
  await reset(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  note('hidden', [['p', account]]);
  await sleep(1300);
  assert.deepEqual(await plays(page), []);
  await page.evaluate(() => {
    delete document.visibilityState;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await tab(page, 'compose').click();
  const composer = view(page, 'compose');
  await composer.locator('textarea').fill('Sound fixture own publication');
  await composer.locator('button.primary').first().click();
  await waitCount(page, 1);
  await sleep(600);
  assert.deepEqual(
    (await plays(page)).map((p) => p.kind),
    ['tink'],
  );
  await sleep(2100);
  await reset(page);
  await tab(page, 'global').click();
  const react = global
    .locator('article.note')
    .filter({ hasText: after })
    .getByRole('button', { name: 'React', exact: true })
    .first();
  await react.click();
  await page.locator('.toast.undo button').first().click();
  await sleep(8500);
  assert.deepEqual(await plays(page), []);
  await tab(page, 'settings').click();
  const master = settings.locator('[data-entry=soundOn] input');
  await master.click();
  note('disabled mention', [['p', account]]);
  await tab(page, 'global').click();
  const off = note('disabled live');
  await global.getByText(off, { exact: true }).first().waitFor();
  await sleep(500);
  assert.deepEqual(await plays(page), []);
  await tab(page, 'settings').click();
  await master.click();
  const second = await ctx.newPage();
  try {
    await second.goto(page.url());
    await tab(second, 'settings').click();
    await second.waitForFunction(() => globalThis.soundDecoded === 3);
    await page.bringToFront();
    // Emulate two simultaneously visible windows when the headless driver backgrounds one.
    for (const p of [page, second])
      await p.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value: 'visible',
        });
        document.dispatchEvent(new Event('visibilitychange'));
      });
    await sleep(1400);
    await reset(page);
    await reset(second);
    note('two-page mention', [['p', account]]);
    await sleep(1600);
    const starts = [...(await plays(page)), ...(await plays(second))];
    assert.deepEqual(
      starts.map((p) => p.kind),
      ['pop'],
    );
  } finally {
    await second.close();
  }
  console.log(
    'extra: pregesture=0 afterGesture=1 bubble hidden=0 own=1 tink undo=0 disabled=0 twoPages=1 pop',
  );
}
