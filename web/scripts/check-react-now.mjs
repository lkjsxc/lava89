// Compare click timestamps with raw EVENT frames received on one disposable relay.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { configureAccount, expect, openContext, startRelay } from './react-now-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const baseline = process.env.LAVA89_REACT_BASE_DIST;
const output = process.env.LAVA89_REACT_OUTPUT;
const sample = process.env.LAVA89_REACT_WIDTH;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const recorded = [];
const publicKey = (key) => Buffer.from(schnorr.getPublicKey(key)).toString('hex');
const hash = (value) => createHash('sha256').update(value).digest('hex');
function sign(key, { kind, created_at, tags, content }) {
  const pubkey = publicKey(key);
  const id = hash(JSON.stringify([0, pubkey, created_at, kind, tags, content]));
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex');
  return { id, pubkey, kind, created_at, tags, content, sig };
}

async function runBuild(browser, name, dist) {
  const modes = [
    [390, 'light'],
    [1440, 'light'],
    [390, 'dark'],
  ];
  for (const [width, theme] of modes)
    if (!sample || String(width) === sample) await runMode(browser, name, dist, width, theme);
}

async function runMode(browser, name, dist, width, theme) {
  const fixtureRelay = await startRelay(repo, dist);
  const { base, relayUrl, wireEvents, frames, held, add } = fixtureRelay;
  try {
    const phone = width === 390;
    const ctx = await openContext(browser, { width, theme, base, relayUrl });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    try {
      const key = schnorr.utils.randomSecretKey();
      const author = schnorr.utils.randomSecretKey();
      const pubkey = publicKey(key);
      const created_at = Math.floor(Date.now() / 1000) - 30;
      const fixture = (kind, content, tags = [], offset = 0) =>
        sign(author, { kind, content, tags, created_at: created_at - offset });
      const note = fixture(1, 'A quiet morning for a walk.');
      const refuse = fixture(1, 'A note for the relay refusal check.', [], 1);
      const picker = fixture(1, 'A note for the emoji picker.', [], 2);
      const act = fixture(7, '⭐', [
        ['e', picker.id],
        ['p', picker.pubkey],
      ]);
      [
        fixture(0, '{"name":"Fixture Author"}'),
        fixture(10002, '', [['r', relayUrl]]),
        picker,
        refuse,
        note,
        act,
        sign(key, { kind: 10002, content: '', tags: [['r', relayUrl]], created_at }),
      ].forEach(add);
      await configureAccount(ctx, { pubkey, relayUrl }, (event) => sign(key, event));
      page.setDefaultTimeout(20_000);
      const tap = (button) => (phone ? button.tap() : button.click());
      // Touch targets that move stay guarded briefly. Wait only between distinct actions.
      const settledLayout = async () => {
        if (phone) await wait(450);
      };
      const row = (e) =>
        page.locator(`.view[data-kind="global"]:visible .note[data-note="${e.id}"]`).first();
      const heart = (e) => row(e).locator('.a-heart');
      const repost = (e) => row(e).locator('.a-repost');
      const menu = (label) => page.getByRole('menuitem', { name: label, exact: true });
      const arm = (key) =>
        page.evaluate((key) => {
          function capture(event) {
            if (!event.isTrusted) return;
            window.reactPresses[key] = performance.timeOrigin + performance.now();
            document.removeEventListener('click', capture, true);
          }
          document.addEventListener('click', capture, true);
        }, key);
      const from = (event, kind) =>
        frames.find(
          (frame) =>
            frame.target === event.id && frame.event.kind === kind && frame.event.pubkey === pubkey,
        );
      const first = async (event, kind, surface) => {
        const limit = Date.now() + 16_000;
        while (!from(event, kind) && Date.now() < limit) await wait(15);
        const frame = from(event, kind);
        assert.ok(frame, `No kind ${kind} EVENT from ${surface}`);
        const press = await page.evaluate((key) => window.reactPresses[key], surface);
        assert.ok(Number.isFinite(press), `No click timestamp for ${surface}`);
        recorded.push({ build: name, width, theme, surface, ms: Math.round(frame.at - press) });
        return frame;
      };
      const settle = (frame, ok) => {
        held.delete(frame.target);
        for (const reply of frame.replies) reply(ok);
      };
      await page.goto(base);
      await tap(page.locator('.acct.out'));
      await tap(page.locator('[data-f="extension"]:visible'));
      await page.locator('.acct:not(.out)').waitFor();
      await heart(note).waitFor();
      await page.evaluate(() => {
        window.reactPresses = {};
        window.reactToasts = [];
        new MutationObserver((records) => {
          for (const record of records)
            for (const node of record.addedNodes)
              if (node instanceof HTMLElement && node.matches('.toast'))
                window.reactToasts.push(node.textContent);
        }).observe(document.body, { childList: true, subtree: true });
      });
      await heart(note).scrollIntoViewIfNeeded();
      await arm('quick');
      if (name === 'candidate') {
        held.add(note.id);
        if (phone) {
          const box = await heart(note).boundingBox();
          const x = box.x + box.width / 2,
            y = box.y + box.height / 2;
          await page.touchscreen.tap(x, y);
          await page.touchscreen.tap(x, y);
        } else await heart(note).dblclick();
      } else await tap(heart(note));
      await expect.pressed(heart(note), true);
      if (name === 'candidate') {
        await expect.busy(heart(note), true);
        await expect.chipCount(row(note), 1);
        settle(await first(note, 7, 'quick'), true);
        await expect.busy(heart(note), false);
        await expect.pressed(heart(note), true);
      }

      await tap(repost(note));
      await arm('repost menu');
      if (name === 'candidate') held.add(note.id);
      await tap(menu('Repost'));
      await expect.pressed(repost(note), true);
      if (name === 'candidate') {
        await expect.busy(repost(note), true);
        assert.match(await row(note).locator('.a-repost > span').textContent(), /^1\+?$/);
        settle(await first(note, 6, 'repost menu'), true);
        await expect.busy(repost(note), false);
        await expect.pressed(repost(note), true);
      }

      if (output) await page.screenshot({ path: join(output, `${name}-${width}-${theme}.png`) });
      if (name === 'baseline') {
        await page.locator('.toast.undo').first().waitFor();
        await first(note, 7, 'quick');
        await first(note, 6, 'repost menu');
        return;
      }

      const choose = async (surface) => {
        const panel = page.locator('.epick');
        await panel.locator('input').fill('party popper');
        const cell = panel.locator('.ecell').filter({ hasText: '🎉' }).first();
        if (surface) await arm(surface);
        await tap(cell);
      };
      const smile = row(picker).locator('.a-smile');
      await smile.scrollIntoViewIfNeeded();
      await settledLayout();
      await tap(smile);
      await choose('emoji picker');
      assert.equal((await first(picker, 7, 'emoji picker')).event.content, '🎉');
      await expect.chipCount(row(picker), 1, '🎉');
      await expect.busy(row(picker).locator('.rchip').filter({ hasText: '🎉' }), false);

      await settledLayout();
      await tap(row(picker).locator('.reactors-toggle'));
      const reactToAct = row(picker).locator(`.actx-react[data-act="${act.id}"]`).first();
      await reactToAct.waitFor();
      await settledLayout();
      await arm('reactor row');
      await tap(reactToAct);
      assert.equal((await first(act, 7, 'reactor row')).event.content, '❤️');
      await expect.busy(reactToAct, false);
      await expect.pressed(reactToAct, true);

      await tap(page.locator('.tab[data-view="napplets"]'));
      const clock = page
        .locator('.event-collection > .note')
        .filter({ has: page.locator('.napplet-pick b', { hasText: /^Clock$/ }) });
      const quick = clock.locator('.a-heart');
      await arm('napplet quick');
      await tap(quick);
      const nappletFrame = await expect.find(() =>
        frames.find(
          (frame) =>
            frame.event.pubkey === pubkey &&
            frame.event.kind === 7 &&
            frame.event.tags.some(
              ([k, kind]) => k === 'k' && ['35129', '5129', '15129'].includes(kind),
            ),
        ),
      );
      await first({ id: nappletFrame.target }, 7, 'napplet quick');
      await expect.pressed(quick, true);

      await tap(page.locator('.tab[data-view="global"]'));
      await settledLayout();
      assert.deepEqual(await page.evaluate(() => window.reactToasts), []);
      assert.deepEqual(
        wireEvents.filter((e) => e.pubkey === pubkey && e.kind === 5),
        [],
      );
      for (const kind of [6, 7])
        assert.equal(
          wireEvents.filter(
            (e) =>
              e.pubkey === pubkey &&
              e.kind === kind &&
              e.tags.some(([tag, id]) => tag === 'e' && id === note.id),
          ).length,
          1,
        );

      const refusal = async (kind, button, activate, surface) => {
        held.add(refuse.id);
        await arm(surface);
        await tap(activate);
        await expect.pressed(button, true);
        await expect.busy(button, true);
        settle(await first(refuse, kind, surface), false);
        await page.locator('.toast', { hasText: 'Refused' }).waitFor();
        await expect.pressed(button, false);
        await expect.busy(button, false);
        assert.equal(await page.locator('.toast.undo').count(), 0);
      };
      await refusal(7, heart(refuse), heart(refuse), 'refused reaction');
      assert.equal(await row(refuse).locator('.rchip').count(), 0);
      await settledLayout();
      await tap(repost(refuse));
      await refusal(6, repost(refuse), menu('Repost'), 'refused repost');
      assert.equal(await row(refuse).locator('.a-repost > span').textContent(), '');
      // Two refusal toasts, in whatever words the strings use now (lava89-words renames them).
      const toasts = await page.evaluate(() => window.reactToasts);
      assert.equal(toasts.length, 2, JSON.stringify(toasts));
      assert.ok(
        toasts.every((x) => /refused/i.test(x)),
        JSON.stringify(toasts),
      );
      const quickSetting = heart(picker);
      // Chromium's emulated touch does not supply the device's long-press contextmenu.
      if (phone) await quickSetting.dispatchEvent('contextmenu', { pointerType: 'touch' });
      else await quickSetting.click({ button: 'right' });
      const beforeChoice = wireEvents.length;
      await choose();
      assert.equal(wireEvents.length, beforeChoice, 'choosing a quick reaction sets the button');
      await page.locator('.toast.undo', { hasText: 'Reaction button' }).waitFor();
      await quickSetting.locator('.qface').waitFor();
      await expect.pressed(quickSetting, true);
      assert.deepEqual(errors, []);
    } catch (error) {
      console.error(`${name} ${width} ${theme}`, recorded, errors);
      if (output)
        await page.screenshot({ path: join(output, `failed-${name}-${width}-${theme}.png`) });
      throw error;
    } finally {
      await ctx.close();
    }
  } finally {
    await fixtureRelay.close();
  }
}

if (output) await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.LAVA89_CHROME,
  args: ['--no-sandbox', '--disable-background-networking'],
});
try {
  if (baseline) await runBuild(browser, 'baseline', resolve(baseline));
  await runBuild(
    browser,
    'candidate',
    resolve(process.env.LAVA89_REACT_DIST ?? join(repo, 'dist')),
  );
  assert.ok(recorded.length);
  if (output)
    await writeFile(join(output, 'timings.json'), `${JSON.stringify(recorded, null, 2)}\n`);
  console.log(JSON.stringify(recorded));
  console.log('ok react now');
} finally {
  await browser.close();
}
