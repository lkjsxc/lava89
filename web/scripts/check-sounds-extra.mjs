// Additional real Worker paths; hidden visibility is explicitly injected, not a native OS suspension.
import assert from 'node:assert/strict';
import { VOICES } from '../src/shared/sound-voices.ts';

const voiceCount = Object.keys(VOICES).length;

async function reactionSounds({
  page,
  global,
  after,
  account,
  note,
  relay,
  plays,
  reset,
  waitCount,
  sleep,
}) {
  const row = (content) => global.locator('article.note').filter({ hasText: content }).first();
  const heart = (target) => target.getByRole('button', { name: 'React', exact: true }).first();
  const on = page.locator('[aria-pressed="true"]');
  const settledOff = page.locator('[aria-pressed="false"]:not([aria-busy="true"])');
  const sent = (kind, target) =>
    relay.published.find(
      (event) =>
        event.kind === kind &&
        event.pubkey === account &&
        event.tags.some(([tag, id]) => tag === 'e' && id === target),
    );

  const rejectedRow = row(after);
  const rejectedTarget = await rejectedRow.getAttribute('data-note');
  assert.ok(rejectedTarget);
  const reject = heart(rejectedRow);
  const undo = page.locator('.toast.undo button').first();
  relay.setAcceptance(
    (event) =>
      event.kind !== 7 || !event.tags.some(([tag, id]) => tag === 'e' && id === rejectedTarget),
  );
  try {
    await reject.click();
    // The release train can check this slice before or after immediate reactions land.
    if (await undo.isVisible()) {
      await undo.click();
      await reject.and(settledOff).waitFor();
      await sleep(8500);
      assert.equal(
        sent(7, rejectedTarget),
        undefined,
        'Undo prevents the reaction from reaching the relay',
      );
      assert.deepEqual(await plays(page), []);
      console.log('reaction: undone=0');
      return;
    }
    await page.locator('.toast', { hasText: 'Refused' }).waitFor({ timeout: 16000 });
    assert.ok(sent(7, rejectedTarget), 'the relay refused the targeted reaction');
    await reject.and(settledOff).waitFor();
    await sleep(300);
    assert.deepEqual(await plays(page), []);
    console.log('reaction: refused=0');
  } finally {
    relay.setAcceptance(() => true);
  }

  const acceptedRow = row(note('accepted reaction'));
  const acceptedTarget = await acceptedRow.getAttribute('data-note');
  assert.ok(acceptedTarget);
  // Let the fresh note's own cue settle before testing its reaction.
  await waitCount(page, 1);
  assert.deepEqual(
    (await plays(page)).map((p) => p.kind),
    ['bubble'],
  );
  await sleep(300);
  await reset(page);
  const accept = heart(acceptedRow);
  await accept.click();
  await waitCount(page, 1, 16000);
  const accepted = sent(7, acceptedTarget);
  assert.ok(accepted, 'the relay received the successful reaction');
  await accept.and(on).waitFor();
  await sleep(2100);
  assert.deepEqual(
    (await plays(page)).map((p) => p.kind),
    ['react'],
  );
  await reset(page);
  await accept.click();
  await accept.and(settledOff).waitFor();
  await sleep(500);
  assert.ok(sent(5, accepted.id), 'the subsequent press removed the published reaction');
  assert.deepEqual(await plays(page), []);
  console.log('reaction: accepted=1 react, removed=0');
}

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
  relay,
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
  await page.waitForFunction((count) => globalThis.soundDecoded === count, voiceCount);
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
    ['shupo'],
  );
  await sleep(2100);
  await reset(page);
  await tab(page, 'global').click();
  await reactionSounds({
    page,
    global,
    after,
    account,
    note,
    relay,
    plays,
    reset,
    waitCount,
    sleep,
  });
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
    await second.waitForFunction((count) => globalThis.soundDecoded === count, voiceCount);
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
    'extra: pregesture=0 afterGesture=1 bubble hidden=0 own=1 shupo disabled=0 twoPages=1 pop',
  );
}
