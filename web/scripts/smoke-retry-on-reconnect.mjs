import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { postFixture } from './smoke-post-latency-fixture.mjs';
import { seedLayouts } from './smoke-seed.mjs';

const baseline = process.argv.includes('--baseline');
const cases = ['intermittent', 'fast', 'silent', 'late', 'close'];
const fixture = await postFixture(resolve(process.env.LKJSTR_SMOKE_DIST ?? 'dist'));
try {
  const browser = await chromium.launch({
    args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  try {
    // Each case isolates storage, SharedWorker, relay paths and signed events.
    for (const mode of cases) await run(browser, mode);
  } finally {
    await browser.close();
  }
} finally {
  await fixture.close();
}

async function run(browser, mode) {
  const intermittent = mode === 'intermittent';
  const body = `reconnect fixture ${mode}`;
  const wire = [];
  const signed = [];
  const routes = fixture.caseRoutes(mode, [intermittent ? 'fast' : mode], [], body, {
    // Schedule past the assertion floor to allow for host timer rounding.
    lateMs: 12_100,
    seedWriters: intermittent,
    wire(route, [type, event], socket) {
      if (type === 'EVENT' && event.kind === 1 && event.content === body)
        wire.push({ stage: type, at: Date.now(), event, route, socket });
    },
    response(route, [type, id, ok], socket) {
      if (type === 'OK' && ok) wire.push({ stage: type, at: Date.now(), id, route, socket });
    },
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'en-US',
  });
  try {
    await seedLayouts(context);
    await context.exposeFunction('fixtureSign', async (event) => {
      const result = await fixture.sign(event);
      if (event.kind === 1) signed.push(result);
      return result;
    });
    const relays = [
      { url: routes.readerUrl, read: true, write: false, search: false },
      { url: routes.writeUrls[0], read: intermittent, write: true, search: false },
    ];
    await context.addInitScript(
      ({ relays, pubkey }) => {
        for (const account of ['', pubkey])
          localStorage.setItem(`lkjstr:relays:${account}`, JSON.stringify(relays));
        window.nostr = { getPublicKey: async () => pubkey, signEvent: window.fixtureSign };
        document.addEventListener(
          'click',
          (event) => {
            if (event.target.closest('.view[data-kind=compose] .cbar button.primary'))
              window.fixtureClick = Date.now();
          },
          true,
        );
      },
      { relays, pubkey: fixture.pubkey },
    );

    const page = await context.newPage();
    await page.goto(fixture.base);
    await page.locator('.view[data-kind=global] .note').first().waitFor();
    await page.locator('.acct.out').click();
    await page.locator('[data-f=extension]:visible').click();
    await page.locator('.acct:not(.out)').waitFor();
    const compose = page.locator('.view[data-kind=compose]:visible');
    await compose.locator('textarea').fill(body);
    const post = compose.getByRole('button', { name: 'Post', exact: true });
    await post.waitFor();
    if (intermittent)
      assert.ok(
        routes.marks.some(({ type }) => type === 'open'),
        'writer was open before the outage',
      );

    const recovery = intermittent ? routes.interruptWrite(12_000) : undefined;
    await post.click();
    const click = await page.evaluate(() => window.fixtureClick);
    assert.ok(click);
    const sent = compose.locator('.csend[data-phase=sent]');
    if (['silent', 'close'].includes(mode)) {
      await compose.locator('.cdraft').first().waitFor({ timeout: 25_000 });
      await page.waitForTimeout(22_000 - Math.min(22_000, Date.now() - click));
      assert.equal(await sent.count(), 0);
    } else {
      await sent.waitFor({ timeout: 32_000 });
    }
    assert.equal(signed.length, 1);
    const event = signed[0];
    const writes = routes.marks.filter(({ type }) => type === 'write');
    assert.ok(writes.length > 0);
    const events = wire.filter(({ stage }) => stage === 'EVENT');
    assert.equal(events.length, writes.length);
    for (const frame of events) assert.deepEqual(frame.event, event);
    const ok = wire.find((frame) => frame.stage === 'OK' && frame.id === event.id);
    const open = routes.marks.find(({ type, at }) => type === 'open' && at >= (recovery ?? click));
    const ms = (at) => (at === undefined ? undefined : at - click);
    console.log(
      JSON.stringify({
        mode,
        clickToOkMs: ms(ok?.at),
        clickToEventMs: writes.map(({ at }) => ms(at)),
        outageEndedMs: ms(recovery),
        firstRecoveryOpenMs: ms(open?.at),
        marks: routes.marks.map(({ type, at }) => [type, ms(at)]),
        id: event.id,
      }),
    );
    if (intermittent) {
      assert.ok(
        routes.marks.some(({ type }) => type === '503'),
        'fixture refused upgrades during outage',
      );
      assert.ok(recovery && open && ok && writes[0].at >= recovery);
      if (!baseline) assert.ok(ok.at - open.at < 750 && ok.at - recovery < 3_000);
      assert.equal(writes.length, 1);
      assert.equal(events[0].socket, ok.socket);
    } else if (mode === 'fast') {
      assert.ok(ok && ok.at - click < 2_000);
    } else if (mode === 'late') {
      assert.ok(ok && ok.at - writes[0].at >= 12_000);
      assert.equal(writes.length, 1);
    } else {
      assert.equal(ok, undefined);
      const quietFrom = mode === 'silent' ? 1_500 : 9_500;
      assert.ok(writes.every(({ at }) => at - click < quietFrom || at - click > 18_000));
    }
    if (ok) assert.equal(await sent.getAttribute('data-event'), event.id);
  } finally {
    await context.close();
  }
}
