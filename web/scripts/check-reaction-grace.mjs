// Exercise actual browser controls and time their raw EVENT frames on a disposable loopback relay.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { configureAccount, expect, openContext, startRelay } from './react-now-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const output = process.env.LAVA89_GRACE_OUTPUT;
const graceMs = 8000;
const results = [];
const publicKey = (key) => Buffer.from(schnorr.getPublicKey(key)).toString('hex');
const hasTag = (event, tag, value) =>
  event.tags.some(([name, item]) => name === tag && item === value);

function sign(key, { kind, created_at, tags, content }) {
  const pubkey = publicKey(key);
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex');
  return { id, pubkey, kind, created_at, tags, content, sig };
}

async function run(browser, width, theme, grace) {
  const fixture = await startRelay(repo, join(repo, 'dist'));
  const { base, relayUrl, add, wireEvents, frames } = fixture;
  try {
    const ctx = await openContext(browser, { width, theme, base, relayUrl });
    try {
      const key = schnorr.utils.randomSecretKey();
      const author = schnorr.utils.randomSecretKey();
      const pubkey = publicKey(key);
      const created_at = Math.floor(Date.now() / 1000) - 30;
      const event = (who, kind, content, tags = []) =>
        sign(who, { kind, content, tags, created_at });
      const note = event(author, 1, 'A quiet morning for a walk.');
      const own = event(key, 1, 'The note that received a reaction.');
      const notification = event(author, 7, '⭐', [
        ['e', own.id],
        ['p', pubkey],
        ['k', '1'],
      ]);
      [
        event(author, 0, '{"name":"Fixture Author"}'),
        event(author, 10002, '', [['r', relayUrl]]),
        event(key, 10002, '', [['r', relayUrl]]),
        note,
        own,
        notification,
      ].forEach(add);
      const signed = [];
      await configureAccount(
        ctx,
        { pubkey, relayUrl, tabs: ['global', 'notifications', 'napplets', 'settings'] },
        (request) => {
          const reply = sign(key, request);
          signed.push(reply);
          return reply;
        },
      );
      const page = await ctx.newPage();
      page.setDefaultTimeout(12_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      const tap = (locator) => (width === 390 ? locator.tap() : locator.click());
      const view = (tab) => page.locator(`.view[data-kind="${tab}"]:visible`);
      const front = async (tab) => {
        if (!(await view(tab).isVisible())) await tap(page.locator(`.tab[data-view="${tab}"]`));
        await view(tab).waitFor();
      };
      const undo = page.locator('.toast.undo');
      const save = async (name) => {
        if (output) await page.screenshot({ path: join(output, `${name}-${width}-${theme}.png`) });
      };
      await page.goto(base);
      await tap(page.locator('.acct.out'));
      await tap(page.locator('[data-f="extension"]:visible'));
      await page.locator('.acct:not(.out)').waitFor();

      const settings = view('settings');
      const search = settings.locator('input[type="search"]');
      const setting = settings.locator('[data-entry="reactionGrace"]');
      const checkbox = setting.getByRole('checkbox', {
        name: 'Time to undo reactions and reposts',
      });
      await front('settings');
      for (const word of ['undo', 'grace', '猶予']) {
        await search.fill(word);
        await checkbox.waitFor();
      }
      assert.equal(await checkbox.isChecked(), false, 'grace is off for a fresh profile');
      if (grace) {
        await search.fill('reaction');
        assert.equal(
          await setting.evaluate((row) => row.previousElementSibling?.getAttribute('data-entry')),
          'quickReaction',
        );
        await checkbox.scrollIntoViewIfNeeded();
        await search.blur();
        await save('setting-off');
        await tap(checkbox);
        assert.equal(await checkbox.isChecked(), true);
        await save('setting-on');
        await page.reload();
        await page.locator('.acct:not(.out)').waitFor();
        await front('settings');
        await search.fill('grace');
        assert.equal(await checkbox.isChecked(), true, 'the setting persists after reload');
      }

      const row = view('global').locator(`.note[data-note="${note.id}"]`).first();
      const heart = row.locator('.a-heart');
      const repost = row.locator('.a-repost');
      const act = view('notifications').locator(
        `.notif .actx-react[data-act="${notification.id}"]`,
      );
      const repostAct = view('notifications').locator(
        `.notif .actx-repost[data-act="${notification.id}"]`,
      );
      const clock = view('napplets')
        .locator('.event-collection > .note')
        .filter({ has: page.locator('.napplet-pick b', { hasText: /^Clock$/ }) })
        .locator('.a-heart');
      const action = (name, tab, button, kind, matchesTarget, prepare) => ({
        name,
        tab,
        button,
        prepare,
        undoText: kind === 7 ? 'Reacted ❤️' : 'Reposted',
        matches: (e) => e.pubkey === pubkey && e.kind === kind && matchesTarget(e),
      });
      const targetsNote = (e) => hasTag(e, 'e', note.id);
      const surfaces = [
        action('note reaction', 'global', heart, 7, targetsNote),
        action('note repost', 'global', repost, 6, targetsNote, async () => {
          await tap(repost);
          return page.getByRole('menuitem', { name: 'Repost', exact: true });
        }),
        action('notification reaction', 'notifications', act, 7, (e) =>
          hasTag(e, 'e', notification.id),
        ),
        action('notification repost', 'notifications', repostAct, 16, (e) =>
          hasTag(e, 'e', notification.id),
        ),
        action('napplet reaction', 'napplets', clock, 7, (e) =>
          ['35129', '5129', '15129'].some((kind) => hasTag(e, 'k', kind)),
        ),
      ];
      const undoFor = (surface) => undo.filter({ hasText: surface.undoText });

      const press = async ({ name, tab, button, prepare }) => {
        await front(tab);
        await expect.pressed(button, false);
        await button.evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
        // Touch guards briefly ignore presses on controls that just moved.
        if (width === 390) await wait(450);
        const trigger = prepare ? await prepare() : button;
        await page.evaluate(() => {
          window.gracePress = undefined;
          function capture(event) {
            if (!event.isTrusted) return;
            window.gracePress = performance.timeOrigin + performance.now();
            document.removeEventListener('click', capture, true);
          }
          document.addEventListener('click', capture, true);
        });
        await tap(trigger);
        const at = await page.evaluate(() => window.gracePress);
        assert.ok(Number.isFinite(at), `${name}: expected a click timestamp`);
        return at;
      };
      if (grace) {
        for (const surface of surfaces) {
          await press(surface);
          await expect.busy(surface.button, true);
          const toast = undoFor(surface);
          await toast.waitFor();
          await expect.pressed(surface.button, true);
          if (surface === surfaces[0]) await save('reaction-undo');
          await tap(toast.getByRole('button', { name: 'Undo', exact: true }));
          await toast.waitFor({ state: 'detached' });
          await expect.pressed(surface.button, false);
        }
        const noteReaction = surfaces[0];
        const heldAt = await press(noteReaction);
        await undoFor(noteReaction).waitFor();
        await page.reload();
        await page.locator('.acct:not(.out)').waitFor();
        await front('global');
        await expect.pressed(heart, false);
        await wait(heldAt + graceMs + 200 - Date.now());
        const canceled = (e) => surfaces.some((surface) => surface.matches(e));
        assert.equal(
          wireEvents.filter(canceled).length,
          0,
          'Undo and reload emitted no held EVENT',
        );
        assert.equal(signed.filter(canceled).length, 0, 'No discarded action reached the signer');
      }

      const publish = async (group) => {
        const pressed = [];
        for (const surface of group) {
          const at = await press(surface);
          if (grace) {
            try {
              await undoFor(surface).waitFor({ timeout: 1500 });
            } catch (error) {
              await save(`failed-${surface.name.replaceAll(' ', '-')}`);
              throw new Error(`${surface.name}: expected an Undo toast`, { cause: error });
            }
            await expect.busy(surface.button, true);
            await expect.pressed(surface.button, true);
            assert.equal(
              signed.filter(surface.matches).length,
              0,
              `${surface.name}: signer waited`,
            );
          } else assert.equal(await undo.count(), 0, `${surface.name}: immediate mode has no Undo`);
          pressed.push({ surface, at });
        }
        for (const { surface, at } of pressed) {
          const until = at + (grace ? graceMs + 5000 : 1000);
          const sample = () => frames.find(({ event }) => surface.matches(event));
          while (!sample() && Date.now() < until) await wait(15);
          const frame = sample();
          assert.ok(frame, `No EVENT from ${surface.name} in time`);
          const ms = frame.at - at;
          assert.ok(grace ? ms >= graceMs : ms <= 1000, `${surface.name}: ${ms} ms`);
          results.push({ width, theme, grace, surface: surface.name, ms: Math.round(ms) });
        }
        for (const { surface } of pressed) {
          await front(surface.tab);
          await expect.busy(surface.button, false);
          await expect.pressed(surface.button, true);
          assert.equal(wireEvents.filter(surface.matches).length, 1);
        }
      };
      await publish(surfaces.slice(0, 2));
      await publish(surfaces.slice(2, 4));
      await publish(surfaces.slice(4));
      assert.deepEqual(
        wireEvents.filter((e) => e.kind === 5 && e.pubkey === pubkey),
        [],
      );
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  } finally {
    await fixture.close();
  }
}

if (output) await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.LAVA89_CHROME,
  args: ['--no-sandbox', '--disable-background-networking'],
});
try {
  for (const width of [390, 1440])
    for (const theme of ['light', 'dark'])
      for (const grace of [false, true]) {
        try {
          await run(browser, width, theme, grace);
        } catch (error) {
          throw new Error(`${width}px ${theme}, reaction grace ${grace ? 'on' : 'off'}`, {
            cause: error,
          });
        }
      }
  if (output)
    await writeFile(join(output, 'timings.json'), `${JSON.stringify(results, null, 2)}\n`);
  console.log(JSON.stringify(results));
  console.log('ok reaction grace');
} finally {
  await browser.close();
}
