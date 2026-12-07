import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium, firefox } from 'playwright-core';
import { eventDigest } from '../../scripts/nostr/event.mjs';
import { expect, openContext, startRelay } from './react-now-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const dist = resolve(process.env.LKJSTR_SMOKE_DIST ?? 'dist');
const baseline = process.argv.includes('--baseline');
const shots = process.env.LKJSTR_NOTE_IDENTITY_SHOTS;
const compose = '.view[data-kind="compose"]:visible';
const home = '.view[data-kind="home"]:visible';

async function check(browser, name, transport) {
  const text = `One held note on ${name} ${transport}`;
  const refusedText = `${text}, first refused`;
  const mirroredText = `${text}, submitted from two pages`;
  const key = schnorr.utils.randomSecretKey();
  const pubkey = Buffer.from(schnorr.getPublicKey(key)).toString('hex');
  const sign = (event) => {
    const id = eventDigest({ ...event, pubkey });
    return {
      ...event,
      pubkey,
      id: id.toString('hex'),
      sig: Buffer.from(schnorr.sign(id, key)).toString('hex'),
    };
  };
  let release;
  let signatures = 0;
  let refusedSignatures = 0;
  let mirroredSignatures = 0;
  const fixture = await startRelay(repo, dist, { holdAll: true });
  const now = Math.floor(Date.now() / 1000);
  fixture.add(
    sign({ kind: 10002, created_at: now - 2, content: '', tags: [['r', fixture.relayUrl]] }),
  );
  fixture.add(sign({ kind: 1, created_at: now - 1, content: 'Local timeline', tags: [] }));
  let context;
  try {
    context = await openContext(browser, { ...fixture, width: 1440, theme: 'light' });
    await context.exposeFunction('signFixture', (event) => {
      if (event.kind === 1 && event.content === refusedText) refusedSignatures++;
      if (event.kind === 1 && event.content === mirroredText) mirroredSignatures++;
      if (event.kind !== 1 || event.content !== text) return sign(event);
      signatures++;
      return new Promise((resolve) => {
        release = () => resolve(sign(event));
      });
    });
    await context.addInitScript(
      ({ pubkey, relayUrl, transport }) => {
        const rival = new URLSearchParams(location.search).has('rival');
        const suffix = rival ? ':rival' : '';
        if (transport === 'dedicated') {
          window.SharedWorker = undefined;
          const Channel = window.BroadcastChannel;
          window.BroadcastChannel = class extends Channel {
            constructor(name) {
              super(name.startsWith('lava89-engine-v1:') ? name + suffix : name);
            }
          };
          const request = navigator.locks.request.bind(navigator.locks);
          navigator.locks.request = (name, ...args) =>
            request(name.startsWith('lava89-engine-v1:') ? name + suffix : name, ...args);
        } else {
          const Shared = window.SharedWorker;
          window.SharedWorker = class extends Shared {
            constructor(url, options) {
              super(url, { ...options, name: options.name + suffix });
            }
          };
        }
        const put = (key, value) => localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
        put('migration', 'owner-audit-1');
        const relay = [{ url: relayUrl, read: true, write: true, search: false }];
        put('relays:', relay);
        put(`relays:${pubkey}`, relay);
        put('settings', { language: 'en', relaySync: false });
        put('layout:guest', { type: 'pane', id: 'visitor', tabs: ['global'], active: 'global' });
        put('layout:main', {
          type: 'split',
          dir: 'row',
          id: 'posting',
          sizes: [0.5, 0.5],
          children: [
            { type: 'pane', id: 'reader', tabs: ['home', 'docs'], active: 'home' },
            { type: 'pane', id: 'writer', tabs: ['compose'], active: 'compose' },
          ],
        });
        window.nostr = {
          getPublicKey: async () => pubkey,
          signEvent: (event) => window.signFixture(event),
        };
      },
      { pubkey, relayUrl: fixture.relayUrl, transport },
    );

    const page = await context.newPage();
    await page.goto(fixture.base);
    await page.locator('.acct.out').click();
    await page.locator('[data-f="extension"]:visible').click();
    await page.locator(home).getByText('Local timeline').waitFor();
    const field = page.locator(`${compose} textarea`);
    await field.fill(text);
    const returned = await field.evaluate((area) => {
      area.closest('.compose').querySelector('.primary').click();
      const ready = !area.value && area === document.activeElement;
      area.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }),
      );
      return ready;
    });
    assert.ok(returned, 'Post immediately clears and refocuses the composer');
    await expect.find(() => release, 18_000, 'held signature');
    const pending = page
      .locator(`${compose} .cdraft[data-phase=signing], ${home} .home-draft[data-phase=signing]`)
      .filter({ hasText: text });
    const visiblePending = await pending.count();
    console.log(JSON.stringify({ browser: name, transport, visiblePending }));
    assert.equal(visiblePending, baseline ? 2 : 1);
    if (shots) {
      await mkdir(shots, { recursive: true });
      await page.screenshot({
        path: resolve(shots, `${baseline ? 'baseline' : 'candidate'}-${name}-${transport}.png`),
        animations: 'disabled',
      });
    }
    if (!baseline) {
      assert.equal(await page.locator(`${home} .home-draft`).filter({ hasText: text }).count(), 1);
      await page.locator('.tab[data-view="docs"] > .tab-pick').click();
      await page.locator(`${compose} .cdraft`).filter({ hasText: text }).waitFor();
      assert.equal(await pending.count(), 1);
      if (shots)
        await page.screenshot({
          path: resolve(shots, `candidate-${name}-${transport}-composer.png`),
          animations: 'disabled',
        });
      await page.locator('.tab[data-view="home"] > .tab-pick').click();
    }
    assert.equal(signatures, 1);
    release();
    const frame = await expect.find(
      () => fixture.frames.find(({ event }) => event.content === text),
      25_000,
    );
    const firstFrameAt = performance.now();
    if (!baseline) {
      const homeCopy = page.locator(
        `${home} .note[data-note="${frame.event.id}"][data-send]:visible, ${home} .home-draft[data-event="${frame.event.id}"]:visible`,
      );
      await homeCopy.first().waitFor();
      assert.equal(await homeCopy.count(), 1);
      assert.equal(
        await page.locator(`${compose} [data-event="${frame.event.id}"]:visible`).count(),
        0,
      );
    }
    const other = await context.newPage();
    await other.goto(`${fixture.base}/?rival`);
    await other.locator(home).getByText('Local timeline').waitFor();
    if (baseline) await expect.find(() => frame.replies.length > 1, 6_000, 'duplicate EVENT');
    else await delay(Math.max(0, 5400 - (performance.now() - firstFrameAt)));
    const wire = frame.replies.length;
    assert.equal(wire, baseline ? 2 : 1);
    assert.equal(signatures, 1);
    frame.replies.forEach((reply) => reply(true));
    await page.bringToFront();
    await page
      .locator(`${compose} .csend[data-phase=sent][data-event="${frame.event.id}"]`)
      .waitFor();
    if (!baseline) {
      await other.reload();
      await other.locator(home).getByText(text, { exact: true }).waitFor();
      assert.equal(await other.locator(`${compose} .cdraft`).filter({ hasText: text }).count(), 0);
      assert.equal(frame.replies.length, 1);

      const otherField = other.locator(`${compose} textarea`);
      await otherField.fill(mirroredText);
      const mirror = await context.newPage();
      await mirror.goto(fixture.base);
      await mirror.locator(home).getByText('Local timeline').waitFor();
      assert.equal(await mirror.locator(`${compose} textarea`).inputValue(), mirroredText);
      await Promise.all([other, mirror].map((view) => view.locator(`${compose} .primary`).click()));
      for (const view of [other, mirror])
        await view.waitForFunction(() => document.querySelector('.compose textarea').value === '');
      const mirrored = await expect.find(() =>
        fixture.frames.find(({ event }) => event.content === mirroredText),
      );
      assert.equal(mirroredSignatures, 1);
      assert.equal(mirrored.replies.length, 1);
      mirrored.replies[0](true);

      await otherField.fill(refusedText);
      await other.locator(`${compose} .primary`).click();
      const refused = await expect.find(() =>
        fixture.frames.find(({ event }) => event.content === refusedText),
      );
      refused.replies[0](false);
      const row = other.locator(`${home} .note`).filter({ hasText: refusedText });
      await row.getByRole('button', { name: 'Retry', exact: true }).click();
      await expect.find(
        () => refused.replies.length === 2,
        18_000,
        'manual retry of the same event',
      );
      assert.equal(refusedSignatures, 1);
      assert.equal(fixture.frames.filter(({ event }) => event.content === refusedText).length, 1);
      refused.replies[1](true);
      await other
        .locator(`${compose} .csend[data-phase=sent][data-event="${refused.event.id}"]`)
        .waitFor();
    }
    console.log(
      JSON.stringify({
        browser: name,
        transport,
        visiblePending,
        wire,
        signatures,
        mirroredSignatures,
        refusedSignatures,
        id: frame.event.id,
      }),
    );
  } finally {
    await context?.close();
    await fixture.close();
  }
}

const selected = process.env.LKJSTR_NOTE_BROWSER;
for (const [name, engine] of Object.entries({ chromium, firefox })) {
  if (selected && selected !== name) continue;
  const browser = await engine.launch();
  try {
    for (const transport of ['shared', 'dedicated']) await check(browser, name, transport);
  } finally {
    await browser.close();
  }
}
