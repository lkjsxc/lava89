// Verify actual controls and retained events when a loopback relay holds its answer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium, firefox } from 'playwright-core';
import {
  committedEvents,
  configureAccount,
  expect,
  openContext,
  startRelay,
} from './react-now-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const dist = process.env.LAVA89_REACTION_DIST ?? join(repo, 'dist');
const deadline = 32_000;
const publicKey = (key) => Buffer.from(schnorr.getPublicKey(key)).toString('hex');
function sign(key, { kind, created_at, tags, content }) {
  const pubkey = publicKey(key);
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex');
  return { id, pubkey, kind, created_at, tags, content, sig };
}

async function check(browser, browserName, role) {
  const relay = await startRelay(repo, dist);
  const key = schnorr.utils.randomSecretKey();
  const author = schnorr.utils.randomSecretKey();
  try {
    const { base, relayUrl, add, frames, held, wireEvents } = relay;
    const pubkey = publicKey(key);
    const created_at = Math.floor(Date.now() / 1000) - 40;
    const fixture = (kind, content, tags = [], who = author) =>
      sign(who, { kind, content, tags, created_at });
    const [heart, picker, chip, repost, refusal, undone] = [
      'heart',
      'picker',
      'chip',
      'repost',
      'refusal',
      'undo',
    ].map((name) => fixture(1, `Settlement fixture ${name}`));
    [heart, picker, chip, repost, refusal, undone].forEach((event) => {
      add(event);
      held.add(event.id);
    });
    add(fixture(10002, '', [['r', relayUrl]]));
    add(fixture(10002, '', [['r', relayUrl]], key));
    add(
      fixture(7, '⭐', [
        ['e', chip.id],
        ['p', chip.pubkey],
        ['k', '1'],
      ]),
    );
    const context = await openContext(browser, { width: 1440, theme: 'light', base, relayUrl });
    try {
      await context.addInitScript(() => {
        window.fixtureWorkers = [];
        for (const name of ['SharedWorker', 'Worker']) {
          const Native = window[name];
          if (!Native) continue;
          window[name] = new Proxy(Native, {
            construct(target, args) {
              if (/engine-(shared|worker)-/.test(String(args[0]))) window.fixtureWorkers.push(name);
              return Reflect.construct(target, args);
            },
          });
        }
      });
      await configureAccount(
        context,
        { pubkey, relayUrl, tabs: ['global', 'settings'], dedicated: role === 'dedicated' },
        (event) => sign(key, event),
      );
      const errors = [];
      const page = await context.newPage();
      page.on('pageerror', (error) => errors.push(error.message));
      page.setDefaultTimeout(6500);
      await page.goto(base);
      await page.locator('.acct.out').click();
      await page.locator('[data-f="extension"]:visible').click();
      await page.locator('.acct:not(.out)').waitFor();
      assert.deepEqual(await page.evaluate(() => [...new Set(window.fixtureWorkers)]), [
        role === 'shared' ? 'SharedWorker' : 'Worker',
      ]);
      const front = async (tab) => {
        const view = page.locator(`.view[data-kind="${tab}"]:visible`);
        if (!(await view.isVisible())) await page.locator(`.tab[data-view="${tab}"]`).click();
        await view.waitFor();
        return view;
      };
      if (role === 'shared') {
        const settings = await front('settings');
        await settings.locator('input[type="search"]').fill('grace');
        await settings.locator('[data-entry="reactionGrace"] input[type="checkbox"]').check();
        await front('global');
      }
      const surfaces = [
        {
          event: heart,
          kind: 7,
          control: '.a-heart',
          count: '.rchip > span:last-child',
        },
        {
          event: picker,
          kind: 7,
          control: '.rchip[data-emoji="🎉"]',
          count: '.rchip > span:last-child',
          async start(row) {
            await row.locator('.a-smile').click();
            await page.locator('.epick input').fill('party popper');
            await page.locator('.epick .ecell').filter({ hasText: '🎉' }).first().click();
          },
        },
        {
          event: chip,
          kind: 7,
          control: '.rchip[data-emoji="⭐"]',
          count: '.rchip > span:last-child',
          total: 2,
        },
        {
          event: repost,
          kind: 6,
          control: '.a-repost',
          count: '.a-repost > span',
          async start(row) {
            await row.locator('.a-repost').click();
            await page.getByRole('menuitem', { name: 'Repost', exact: true }).click();
          },
        },
      ];
      const rowSelector = (event) => `.view[data-kind="global"] .note[data-note="${event.id}"]`;
      const row = (event, owner = page) => owner.locator(rowSelector(event)).first();
      const control = (surface, owner = page) => row(surface.event, owner).locator(surface.control);
      if (role === 'shared') {
        const undoHeart = row(undone).locator('.a-heart');
        await undoHeart.click();
        await expect.pressed(undoHeart, true);
        await page
          .locator('.toast.undo')
          .getByRole('button', { name: 'Undo', exact: true })
          .click();
        await expect.pressed(undoHeart, false);
        await expect.busy(undoHeart, false);
      }
      const first = (event, kind) =>
        expect.find(
          () => frames.find((f) => f.target === event.id && f.event.kind === kind),
          13_000,
          `kind ${kind} EVENT`,
        );
      for (const surface of surfaces) {
        const { start } = surface;
        if (start) await start(row(surface.event));
        else if (surface.event === chip) await control(surface).press('Enter');
        else await control(surface).click();
        await expect.pressed(control(surface), true);
        await expect.busy(control(surface), true);
      }
      const refused = row(refusal).locator('.a-heart');
      await refused.click();
      await expect.pressed(refused, true);
      await expect.busy(refused, true);

      const pending = await Promise.all(surfaces.map((s) => first(s.event, s.kind)));
      const declined = await first(refusal, 7);
      for (const reply of declined.replies) reply(false);
      await expect.pressed(refused, false);
      await expect.busy(refused, false);
      assert.equal(await row(refusal).locator('.rchip').count(), 0);

      const selectors = surfaces.map(({ event, control, count, total }) => ({
        selector: `${rowSelector(event)} ${control}`,
        countSelector: `${rowSelector(event)} ${count}`,
        count: total ?? 1,
      }));
      const armed = await page.evaluate((selectors) => {
        const losses = [];
        function sample() {
          const view = document.querySelector('.view[data-kind="global"]');
          if (view?.getClientRects().length) {
            selectors.forEach(({ selector, countSelector, count }, index) => {
              const pressed = document.querySelector(selector)?.getAttribute('aria-pressed');
              const shownCount = Number.parseInt(
                document.querySelector(countSelector)?.textContent,
                10,
              );
              if (
                (pressed !== 'true' || shownCount !== count) &&
                !losses.some((row) => row.index === index)
              )
                losses.push({ index, pressed, shownCount, at: Date.now() });
            });
          }
          window.readSettlementSample = (stop) => {
            if (stop) cancelAnimationFrame(frame);
            return losses;
          };
          const frame = requestAnimationFrame(sample);
        }
        sample();
        return Date.now();
      }, selectors);
      assert.ok(armed < pending[0].at + deadline, 'sampling began before the late responses');
      await front('settings');
      await front('global');
      const peer = await context.newPage();
      await peer.goto(base);
      await peer.locator('.acct:not(.out)').waitFor();
      await control(surfaces[0], peer).waitFor();
      await page.bringToFront();

      await wait(Math.max(...pending.map(({ at }) => at)) + deadline - Date.now());
      const beforeOK = await page.evaluate(
        (selectors) =>
          selectors.map(({ selector }) =>
            document.querySelector(selector)?.getAttribute('aria-busy'),
          ),
        selectors,
      );
      for (const frame of pending) for (const reply of frame.replies) reply(true);
      const events = pending.map(({ event }) => event);
      const framesPerAction = [...surfaces, { event: refusal, kind: 7 }].map(
        (surface) =>
          wireEvents.filter(
            (event) =>
              event.pubkey === pubkey &&
              event.kind === surface.kind &&
              event.tags.some(([tag, id]) => tag === 'e' && id === surface.event.id),
          ).length,
      );
      const losses = await page.evaluate(() => window.readSettlementSample(false));
      console.log(JSON.stringify({ browserName, role, beforeOK, losses, framesPerAction }));
      assert.deepEqual(losses, [], 'the pressed state or count briefly disappeared after sending');
      assert.deepEqual(beforeOK, Array(surfaces.length).fill('true'));
      assert.deepEqual(framesPerAction, Array(surfaces.length + 1).fill(1));
      assert.ok(!frames.some((frame) => frame.target === undone.id));
      for (const surface of surfaces) {
        await expect.pressed(control(surface), true);
        await expect.busy(control(surface), false);
      }
      assert.deepEqual(await page.evaluate(() => window.readSettlementSample(true)), []);
      await expect.find(
        () => committedEvents(page, events),
        9000,
        'exact signed IndexedDB checkpoints',
      );
      // A dedicated second graph refreshes its reads independently of the sender.
      if (role === 'dedicated') await peer.reload();
      for (const surface of surfaces) await expect.pressed(control(surface, peer), true);
      await peer.close();
      relay.setUnavailable(true);
      await page.reload();
      await page.locator('.acct:not(.out)').waitFor();
      for (const surface of surfaces) await expect.pressed(control(surface), true);
      await expect.pressed(refused, false);
      assert.equal(await committedEvents(page, [declined.event]), false);
      assert.deepEqual(errors, []);
      console.log(
        `ok ${browserName} ${role} late OK, one EVENT per action, refusal, second page and reload`,
      );
    } finally {
      await context.close();
    }
  } finally {
    key.fill(0);
    author.fill(0);
    await relay.close();
  }
}

const runs = await Promise.allSettled(
  Object.entries({ chromium, firefox }).map(async ([name, engine]) => {
    const browser = await engine.launch();
    try {
      const roles = await Promise.allSettled(
        ['shared', 'dedicated'].map((role) => check(browser, name, role)),
      );
      for (const [index, outcome] of roles.entries()) {
        if (outcome.status === 'fulfilled') continue;
        console.error(name, ['shared', 'dedicated'][index], outcome.reason);
        process.exitCode = 1;
      }
    } finally {
      await browser.close();
    }
  }),
);
for (const outcome of runs) {
  if (outcome.status === 'fulfilled') continue;
  console.error(outcome.reason);
  process.exitCode = 1;
}
