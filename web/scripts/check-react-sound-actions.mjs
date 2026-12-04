import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { controls } from './check-react-sound-fixture.mjs';
import { expect } from './react-now-fixture.mjs';
import { writeSoundWav } from './sounds-audio-hook.mjs';

const tagged = (event, name, value) =>
  event.tags.some(([tag, item]) => tag === name && item === value);
const clear = (page) =>
  page.evaluate(() => {
    window.soundStarts.length = 0;
  });
async function press(button) {
  const page = button.page();
  await button.waitFor();
  await page.evaluate(() => {
    window.addEventListener(
      'click',
      (event) => {
        window.soundTap = event.timeStamp + performance.timeOrigin;
      },
      { once: true, capture: true },
    );
  });
  await button.click();
  return page.evaluate(() => window.soundTap);
}

function respond(frame, ok = true) {
  const at = Date.now();
  frame.replies.forEach((reply) => reply(ok));
  return at;
}

export async function checkReactActions(
  f,
  { name, grace, baseline, evidence, inspect, starts, waitForStarts },
) {
  const { page, pubkey, frames, notes } = f;
  const { view, front, search, settings } = controls(page);
  const row = (i) => view('global').locator(`.note[data-note="${notes[i].id}"]`).first();
  const heart = (i) => row(i).locator('.a-heart');
  const mine = ({ event }) => event.pubkey === pubkey;
  const frameFor = (i, kind) =>
    frames.find(
      (frame) => mine(frame) && frame.event.kind === kind && frame.target === notes[i].id,
    );
  const undo = page.locator('.toast.undo');
  const napplet = view('napplets')
    .locator('.event-collection > .note')
    .filter({
      has: page.locator('.napplet-pick b', { hasText: /^Clock$/ }),
    })
    .locator('.a-heart');
  const timing = (played, tap, ok) =>
    played ? { tapMs: Math.round(played.at - tap), okMs: Math.round(played.at - ok) } : null;
  const log = (action, values) =>
    console.log(JSON.stringify({ browser: name, grace, action, ...values }));

  try {
    await page.locator('.acct.out').click();
    await view('account').locator('[data-f=extension]').click();
    await page.locator('.acct:not(.out)').waitFor();
    await search('Sounds');
    assert.equal(await settings('soundOn').locator('input').isChecked(), false);
    assert.equal(await settings('soundMine').locator('input').isChecked(), true);
    assert.equal(await settings('soundVolume').locator('input').inputValue(), '25');
    await settings('soundOn').locator('input').click();
    if (grace) {
      await search('grace');
      await settings('reactionGrace').locator('input').click();
    }
    await front('global');
    for (const action of ['heart', 'emoji picker', 'plain repost', 'napplet']) {
      await clear(page);
      let button, readFrame;
      if (action === 'heart') {
        button = heart(0);
        readFrame = () => frameFor(0, 7);
      } else if (action === 'emoji picker') {
        await row(1).locator('.a-smile').click();
        button = page
          .locator('.epick .ecell:not([data-emoji-url])')
          .filter({ hasNotText: /^(❤️|❤|\+)$/ })
          .first();
        readFrame = () => frameFor(1, 7);
      } else if (action === 'plain repost') {
        await row(2).locator('.a-repost').click();
        button = page.getByRole('menuitem', { name: 'Repost', exact: true });
        readFrame = () => frameFor(2, 6);
      } else {
        await front('napplets');
        button = napplet;
        readFrame = () =>
          frames.find(
            (frame) =>
              mine(frame) &&
              frame.event.kind === 7 &&
              ['35129', '5129', '15129'].some((kind) => tagged(frame.event, 'k', kind)),
          );
      }
      const tap = await press(button);
      if (grace) {
        await undo.waitFor();
        assert.equal(readFrame(), undefined, `${action} Grace held the event`);
      }
      const frame = await expect.find(readFrame, 12_000);
      if (grace) assert.ok(frame.at - tap >= 8000, `${action} grace interval`);
      await wait(100);
      assert.deepEqual(await starts(page), [], `${action} before relay OK`);
      const ok = respond(frame);
      const kind = baseline
        ? action === 'napplet'
          ? undefined
          : 'tink'
        : action === 'plain repost'
          ? 'repost'
          : 'react';
      if (kind) await waitForStarts(page, 1);
      await wait(2150);
      const played = await starts(page);
      assert.equal(played.length, kind ? 1 : 0, action);
      if (kind) {
        inspect(played[0], kind);
        assert.ok(played[0].at >= ok && played[0].at - ok < 1500, `${action} OK interval`);
      }
      log(action, { starts: played.map((p) => p.kind), times: timing(played[0], tap, ok) });
      if (
        !baseline &&
        evidence &&
        name === 'chromium' &&
        !grace &&
        ['heart', 'plain repost'].includes(action)
      )
        writeSoundWav(join(evidence, `${kind}-send.wav`), played[0]);
    }
    await front('global');
    await clear(page);
    if (grace) {
      const tap = await press(heart(3));
      await undo.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect.pressed(heart(3), false);
      // Use the cancelled action's full grace window while the refusal runs.
      await press(heart(4));
      const refused = await expect.find(() => frameFor(4, 7), 12_000);
      respond(refused, false);
      await expect.busy(heart(4), false);
      assert.ok(Date.now() - tap >= 8000);
      assert.equal(frameFor(3, 7), undefined);
      log('Undo during grace', { wire: 0, starts: (await starts(page)).length });
    } else {
      await press(heart(4));
      respond(await expect.find(() => frameFor(4, 7), 12_000), false);
      await expect.busy(heart(4), false);
    }
    await expect.pressed(heart(4), false);
    await wait(500);
    assert.deepEqual(await starts(page), [], 'refused send and Undo are silent');
    log('refused heart', { starts: 0 });

    await press(heart(0));
    const original = frameFor(0, 7).event.id;
    respond(
      await expect.find(() =>
        frames.find((frame) => mine(frame) && frame.event.kind === 5 && frame.target === original),
      ),
    );
    await expect.pressed(heart(0), false);
    await wait(500);
    assert.deepEqual(await starts(page), [], 'deletion is silent');
    log('delete reaction', { starts: 0 });

    await clear(page);
    const taps = [await press(heart(5)), await press(heart(6))];
    const fastFrames = await Promise.all(
      [5, 6].map((i) => expect.find(() => frameFor(i, 7), 12_000)),
    );
    const oks = fastFrames.map((frame) => respond(frame));
    await expect.busy(heart(5), false);
    await expect.busy(heart(6), false);
    await waitForStarts(page, baseline ? 1 : 2);
    await wait(2150);
    const fast = await starts(page);
    assert.equal(fast.length, baseline ? 1 : 2, 'rapid accepted reactions');
    fast.forEach((played, i) => {
      inspect(played, baseline ? 'tink' : 'react');
      assert.ok(played.at >= oks[i], 'rapid reaction after relay OK');
      if (i > 0) assert.ok(played.at - fast[i - 1].at >= 249, '250 ms playback spacing');
    });
    log('rapid hearts', {
      starts: fast.map((p) => p.kind),
      times: fast.map((p, i) => timing(p, taps[i], oks[i])),
    });

    if (!baseline && !grace) {
      await clear(page);
      await search('Sounds');
      await settings('soundMine').locator('input').click();
      await front('global');
      await press(heart(7));
      respond(await expect.find(() => frameFor(7, 7)));
      await expect.busy(heart(7), false);
      await expect.pressed(heart(7), true);
      await wait(500);
      assert.deepEqual(await starts(page), [], 'accepted reaction with What you send off');
      log('What you send off', { starts: 0 });
    }
    assert.deepEqual(f.errors, []);
  } finally {
    await f.dispose();
  }
}
