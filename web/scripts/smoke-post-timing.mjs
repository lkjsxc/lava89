// Real Worker, real socket, real composer; the send log is copied from Settings › About › Copy for a report (owner
// Post 196288, 2026-12-10: no send-log button on the post). All events stay on loopback.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { postFixture } from './smoke-post-latency-fixture.mjs';
import { seedLayouts } from './smoke-seed.mjs';

const fixture = await postFixture(process.env.LKJSTR_SMOKE_DIST ?? 'dist');
const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
  for (const signer of ['extension', 'local']) {
    const body = `post-timing-${signer}`;
    const events = [];
    const oks = [];
    const routes = fixture.caseRoutes(body, ['late'], [], body, {
      // The relay answers late, so the log is read once while the note waits for its signer.
      lateMs: 5500,
      wire(route, [type, event]) {
        if (type === 'EVENT' && event.kind === 1 && event.content === body)
          events.push({ route, id: event.id, at: Date.now() });
      },
      response(route, [type, id, accepted]) {
        if (type === 'OK' && accepted) oks.push({ route, id, at: Date.now() });
      },
    });
    const relays = [
      { url: routes.readerUrl, read: true, write: false, search: false },
      { url: routes.writeUrls[0], read: false, write: true, search: false },
    ];
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: 'en-US',
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: fixture.base });
    // No Home tile: the composer stays in its own tile while Settings opens in the other. Runs before seedLayouts, which
    // keeps what is saved.
    await context.addInitScript(() => {
      const tile = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
      const main = {
        type: 'split',
        id: 'r',
        dir: 'row',
        sizes: [0.5, 0.5],
        children: [tile('a', ['global']), tile('d', ['compose'])],
      };
      if (!localStorage.getItem('lkjstr:layout:main'))
        localStorage.setItem('lkjstr:layout:main', JSON.stringify(main));
    });
    await seedLayouts(context);
    let requested;
    let replied;
    let release;
    await context.exposeFunction('signFixture', async (event) => {
      if (event.kind === 1) {
        requested = Date.now();
        await new Promise((resolve) => {
          release = resolve;
        });
      }
      const signed = await fixture.sign(event);
      if (event.kind === 1) replied = Date.now();
      return signed;
    });
    await context.addInitScript(
      ({ relays, pubkey }) => {
        const save = (who) => localStorage.setItem(`lkjstr:relays:${who}`, JSON.stringify(relays));
        save('');
        save(pubkey);
        const Native = window.SharedWorker;
        window.SharedWorker = class extends Native {
          constructor(...args) {
            super(...args);
            this.port.addEventListener('message', ({ data }) => {
              if (data.t === 'accounts' && data.active) save(data.active);
            });
          }
        };
        window.nostr = { getPublicKey: async () => pubkey, signEvent: window.signFixture };
      },
      { relays, pubkey: fixture.pubkey },
    );
    const page = await context.newPage();
    // Copies the report from Settings › About, pressing again until it holds what `ready` wants: the Worker may record
    // a relay's answer a moment after the relay sent it.
    const report = async (ready) => {
      await page.locator('.brand').click();
      await page.getByRole('menuitem', { name: /^About lava89/ }).click();
      const copy = page
        .locator('.view[data-kind="settings"]:visible [data-entry="about"] .actions button')
        .first();
      let text = '';
      for (let n = 0; n < 20 && !ready(text); n++) {
        await page.evaluate(() => navigator.clipboard.writeText(''));
        text = '';
        await copy.click();
        for (let m = 0; m < 50 && !text; m++) {
          await delay(50);
          text = await page.evaluate(() => navigator.clipboard.readText());
        }
        if (!ready(text)) await delay(250);
      }
      assert.ok(ready(text), text);
      return text;
    };
    await page.goto(fixture.base);
    await page.locator('.view[data-kind="global"] .note').first().waitFor();
    await page.locator('.acct.out').click();
    await page.locator(`[data-f="${signer === 'local' ? 'create' : 'extension'}"]:visible`).click();
    await page.locator('.acct:not(.out)').waitFor();
    if (signer === 'local') await page.locator('.kbox [data-f="done"]').click();
    const compose = page.locator('.view[data-kind="compose"]:visible');
    await compose.locator('textarea').fill(body);
    const start = Date.now();
    await compose.getByRole('button', { name: 'Post', exact: true }).click();
    if (signer === 'extension') {
      for (let n = 0; !release && n < 100; n++) await delay(30);
      assert.ok(release, 'signer received request');
      assert.equal(await page.getByRole('button', { name: 'Copy send log' }).count(), 0);
      const pending = await report((text) => text.includes('signerCall:'));
      assert.ok(pending.startsWith('lava89 '), pending);
      assert.ok(pending.includes('signerRequest:') && !pending.includes('signerReply:'));
      assert.ok(pending.includes('Worker route timing: unavailable'));
      release();
    }
    for (let n = 0; !oks.length && n < 400; n++) await delay(30);
    const id = oks[0]?.id;
    assert.ok(id && events.some((event) => event.id === id), 'the relay accepted the note');
    const text = await report((text) => text.includes(id) && text.includes('accepted=true'));
    assert.ok(text.includes('status: sent'));
    assert.ok(text.includes('dispatch:') && text.includes('signedAt:'));
    const field = (key) => Number(text.match(new RegExp(`^${key}: (\\d+)$`, 'm'))?.[1]);
    const click = Number(text.match(/^click: (\d+)$/m)?.[1]);
    assert.ok(click >= start && click <= Date.now());
    if (signer === 'extension') {
      assert.ok(Math.abs(field('signerCall') - requested) < 1000);
      assert.ok(Math.abs(field('signerReply') - replied) < 1000);
    }
    const wire = text.match(
      /EVENT first=(\d+) last=(\d+) count=\d+; OK first=(\d+) last=(\d+) accepted=true/,
    );
    assert.ok(wire, text);
    assert.ok(Math.abs(Number(wire[1]) - events[0].at) < 1000);
    assert.ok(Math.abs(Number(wire[3]) - oks.find((o) => o.id === id).at) < 1000);
    assert.ok(!text.includes(body) && !text.includes('127.0.0.1'));
    console.log(`ok ${signer} post timing`, text);
    if (process.env.LAVA89_POST_TIMING_SHOTS) {
      await page.screenshot({ path: `${process.env.LAVA89_POST_TIMING_SHOTS}/${signer}-1440.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: `${process.env.LAVA89_POST_TIMING_SHOTS}/${signer}-390.png` });
    }
    await context.close();
  }
} finally {
  await browser.close();
  await fixture.close();
}
