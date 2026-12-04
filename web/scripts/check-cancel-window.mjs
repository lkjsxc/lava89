// Production Worker, rendered controls and recorded EVENT frames on an isolated loopback relay.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import {
  ada,
  begin,
  choose,
  configure,
  mute,
  other,
  pubkey,
  reader,
  seedRelay,
  send,
  untilMessage,
} from './cancel-window-fixture.mjs';
import { expect, openContext, startRelay } from './react-now-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const output = process.env.LAVA89_ACTION_WINDOW_SHOTS;
const shotOnly = process.env.LAVA89_ACTION_WINDOW_LOOK_ONLY === '1';
const shotWidth = Number(process.env.LAVA89_ACTION_WINDOW_SHOT_WIDTH || 0);
const state = (page, phase) => page.locator(`.action-windows [data-action-phase="${phase}"]`);
const visibleNote = (page, note) =>
  page.locator('.view[data-kind="global"]:visible').getByText(note.content);
const tagged = (event, key) => event.tags.some(([name, item]) => name === 'p' && item === key);
const deadlineFor = async (page, target, account) => {
  const receipt = await page.waitForFunction(
    ({ target, account }) =>
      window.cancelFixture.history.findLast(
        (msg) =>
          msg.t === 'action.window' &&
          msg.phase === 'pending' &&
          msg.account === account &&
          msg.label.target === target &&
          msg.deadline > Date.now() + 8000,
      ),
    { target, account },
    { timeout: 4000 },
  );
  return (await receipt.jsonValue()).deadline;
};

async function checkVisual(page, fixture, notes, width, theme, lang) {
  const pending = state(page, 'pending');
  const acrossAccounts = !shotOnly || lang === 'en';
  const pressMute = async (index, name) => {
    const label = lang === 'ja' ? `${name}をミュートしました` : `Muted ${name}`;
    await mute(page, notes[index], name, lang, width, Boolean(output) && width === 390);
    await pending.getByText(label, { exact: true }).waitFor({ timeout: 4000 });
    await visibleNote(page, notes[index]).waitFor({ state: 'hidden', timeout: 4000 });
  };
  await pressMute(0, 'Ada');
  await pending.first().waitFor();
  assert.equal(fixture.wireEvents.length, 0, 'the immediate projection had no relay publication');
  if (acrossAccounts) await choose(page, other);
  await pressMute(1, 'Bea');
  await pressMute(2, 'Cam');
  await pending.nth(2).waitFor({ timeout: 4000 });
  assert.equal(await pending.count(), 3);
  const labels = await pending.locator('[role="status"]').allTextContents();
  assert.deepEqual(
    labels,
    lang === 'ja'
      ? ['Camをミュートしました', 'Beaをミュートしました', 'Adaをミュートしました']
      : ['Muted Cam', 'Muted Bea', 'Muted Ada'],
  );
  if (acrossAccounts) {
    assert.equal(await pending.nth(2).locator('.av.xs').count(), 1);
    assert.equal(
      await pending
        .nth(2)
        .locator('.av.xs')
        .evaluate((el) => el.getBoundingClientRect().width),
      16,
    );
  }
  const newest = pending.first();
  assert.equal(await newest.getByRole('button').textContent(), lang === 'ja' ? '取り消す' : 'Undo');
  const counter = newest.locator('.action-window-countdown');
  assert.match(await counter.textContent(), lang === 'ja' ? /^\d+秒$/ : /^\d+s$/);
  assert.equal(await counter.evaluate((el) => getComputedStyle(el).fontWeight), '400');

  const placement = await newest.evaluate((el) => {
    const toast = el.closest('.action-windows').getBoundingClientRect();
    const base = document
      .querySelector(innerWidth <= 480 ? '.bar' : '.pane.cur')
      .getBoundingClientRect();
    return {
      center: (toast.left + toast.right) / 2 - (base.left + base.right) / 2,
      bottom: toast.bottom - base.bottom,
      top: toast.bottom - base.top,
    };
  });
  assert(Math.abs(placement.center) < 3, 'the stack is centered in its active tile or phone stage');
  assert(width === 390 ? placement.top <= -18 : Math.abs(placement.bottom + 20) < 3);
  if (output) await page.screenshot({ path: join(output, `cancel-${width}-${theme}-${lang}.png`) });
  await page.keyboard.press('Escape');
  const cancelled = state(page, 'cancelled');
  await cancelled.waitFor();
  assert.equal(
    await cancelled.locator('[role="status"]').textContent(),
    lang === 'ja' ? '取り消しました' : 'Cancelled',
  );
  await visibleNote(page, notes[2]).waitFor();
  await pending.first().locator('button').click();
  await pending.first().locator('button').click();
  await pending.first().waitFor({ state: 'hidden' });
  await cancelled.first().waitFor({ state: 'hidden', timeout: 4000 });
  assert.equal(fixture.wireEvents.length, 0, 'cancelled edits did not publish');
}

async function checkDispatch(ctx, page, fixture, notes) {
  await choose(page, reader);
  const target = pubkey(5);
  fixture.held.add(undefined);
  await mute(page, notes[2], 'Cam', 'en', 1440);
  const deadline = await deadlineFor(page, 'Cam', reader);
  assert.equal(fixture.wireEvents.length, 0);
  const failed = await expect.find(
    () => fixture.frames.find(({ event }) => event.kind === 10000 && tagged(event, target)),
    16000,
  );
  assert(failed.at >= deadline - 15, 'publication began after its twelve-second window');
  assert.equal(failed.event.pubkey, reader);
  for (const reply of failed.replies) reply(false);
  const retry = state(page, 'failed').getByRole('button', { name: 'Retry' });
  await retry.waitFor({ timeout: 40000 });
  fixture.held.delete(undefined);
  await retry.click();
  await expect.find(
    () => fixture.wireEvents.filter((event) => event.id === failed.event.id).length === 2,
  );
  await state(page, 'failed').waitFor({ state: 'hidden' });

  const action = (on) => ({
    t: 'action.window',
    op: 'stage',
    action: { a: 'mute', as: reader, target: { k: 'person', pubkey: ada }, on },
  });
  const first = await send(page, action(true));
  await untilMessage(page, first, 'pending');
  const reverse = await send(page, action(false));
  await untilMessage(page, first, 'superseded');
  await untilMessage(page, reverse, 'pending');
  const last = await send(page, action(true));
  await untilMessage(page, reverse, 'superseded');
  await untilMessage(page, last, 'pending');
  await choose(page, other);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.visibilityState;
  });
  const sent = await expect.find(() =>
    fixture.frames.find(({ event }) => event.kind === 10000 && tagged(event, ada)),
  );
  assert.equal(
    sent.event.pubkey,
    reader,
    'the hidden page kept the account that staged the action',
  );
  assert.equal(
    fixture.frames.filter(({ event }) => event.kind === 10000 && tagged(event, ada)).length,
    1,
  );
  await untilMessage(page, last);

  const survivor = await begin(ctx, fixture.base, false);
  await page.bringToFront();
  await choose(page, reader);
  await mute(page, notes[3], 'Dee', 'en', 1440);
  const closeDeadline = await deadlineFor(page, 'Dee', reader);
  await page.close();
  const closed = await expect.find(() =>
    fixture.frames.find(({ event }) => event.kind === 10000 && tagged(event, pubkey(6))),
  );
  assert(
    closed.at < closeDeadline,
    'closing one tab published while its SharedWorker still had a client',
  );
  await survivor.close();
  await wait(300);
  assert(
    !fixture.frames.some(({ event }) => event.kind === 10000 && tagged(event, pubkey(4))),
    'a cancelled action never reached the relay across later writes',
  );
}

const browser = await chromium.launch({
  args: ['--no-sandbox', '--disable-background-networking'],
  ...(process.env.LAVA89_CHROME ? { executablePath: process.env.LAVA89_CHROME } : {}),
});
try {
  if (output) await mkdir(output, { recursive: true });
  for (const width of [390, 1440]) {
    if (output && shotWidth && width !== shotWidth) continue;
    for (const theme of output ? ['light', 'dark'] : ['light']) {
      for (const lang of output ? ['en', 'ja'] : ['en']) {
        const fixture = await startRelay(repo, join(repo, 'dist'));
        const { notes } = seedRelay(fixture);
        const ctx = await openContext(browser, {
          width,
          theme,
          base: fixture.base,
          relayUrl: fixture.relayUrl,
          locale: lang === 'en' ? 'en-US' : 'ja-JP',
        });
        try {
          await configure(ctx, fixture.relayUrl, width);
          const page = await begin(ctx, fixture.base);
          const errors = [];
          page.on('pageerror', (err) => errors.push(String(err)));
          try {
            await checkVisual(page, fixture, notes, width, theme, lang);
          } catch (error) {
            const updates = await page.evaluate(() =>
              window.cancelFixture.history
                .filter(
                  (msg) =>
                    (msg.t === 'action.window' && msg.phase !== 'snapshot') ||
                    msg.t === 'fixture.flush' ||
                    msg.t === 'result',
                )
                .map(({ t, req, phase, label, ok, at, deadline, visibility, error }) => ({
                  t,
                  req,
                  phase,
                  label,
                  ok,
                  at,
                  deadline,
                  visibility,
                  code: error?.code,
                })),
            );
            throw new Error(
              `Browser case ${width} ${theme} ${lang} failed: ${JSON.stringify(updates)}`,
              { cause: error },
            );
          }
          if (!shotOnly && width === 1440 && theme === 'light' && lang === 'en') {
            await checkDispatch(ctx, page, fixture, notes);
          }
          assert.deepEqual(errors, []);
          console.log(`ok cancel window in production ${width} ${theme} ${lang}`);
        } finally {
          await ctx.close();
          await fixture.close();
        }
      }
    }
  }
} finally {
  await browser.close();
}
