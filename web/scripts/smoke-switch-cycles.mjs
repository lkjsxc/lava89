// The relay's accepting socket is the latency witness: a fast replacement on
// loopback could hide the cost of losing a working connection on a real link.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { withLifecycleBrowser } from './lifecycle-browser.mjs';
import { postFixture } from './smoke-post-latency-fixture.mjs';
import { seedLayouts } from './smoke-seed.mjs';

const fixture = await postFixture(process.env.LKJSTR_SMOKE_DIST ?? 'dist');
const counts = [0, 1, 5, 20, 50];

async function run(context, browser, signer) {
  const name = `${browser}-${signer}`;
  const posts = [],
    acknowledgments = [],
    signed = [];
  const routes = fixture.caseRoutes(name, ['fast'], [], (body) => body.startsWith(name), {
    wire(route, [type, event], socket) {
      if (type === 'EVENT' && event.kind === 1)
        posts.push({ route, socket, id: event.id, body: event.content, at: Date.now() });
    },
    response(route, [type, id, accepted], socket) {
      if (type === 'OK' && accepted) acknowledgments.push({ route, socket, id, at: Date.now() });
    },
  });
  const relays = [
    { url: routes.readerUrl, read: true, write: true, search: false },
    { url: routes.writeUrls[0], read: false, write: true, search: false },
  ];
  await seedLayouts(context);
  let releaseSign, requestSign;
  await context.exposeFunction('fixtureSign', async (event) => {
    const entry = { body: event.content, request: Date.now() };
    signed.push(entry);
    if (requestSign) {
      const started = requestSign;
      requestSign = undefined;
      await new Promise((resolve) => {
        releaseSign = resolve;
        started();
      });
    }
    const result = await fixture.sign(event);
    Object.assign(entry, { reply: Date.now(), id: result.id });
    return result;
  });
  await context.addInitScript(
    ({ relays, pubkey }) => {
      if (location.protocol !== 'http:') return;
      const save = (who) => localStorage.setItem(`lkjstr:relays:${who}`, JSON.stringify(relays));
      save('');
      save(pubkey);
      if (window.SharedWorker) {
        const Native = window.SharedWorker;
        window.SharedWorker = class extends Native {
          constructor(...args) {
            super(...args);
            this.port.addEventListener('message', ({ data }) => {
              if (data.t === 'accounts' && data.active) save(data.active);
            });
          }
        };
      }
      window.nostr = { getPublicKey: async () => pubkey, signEvent: window.fixtureSign };
      document.addEventListener(
        'click',
        (e) => {
          if (e.target.closest('.view[data-kind="compose"] .cbar button.primary'))
            window.lastPress = Date.now();
        },
        true,
      );
    },
    { relays, pubkey: fixture.pubkey },
  );
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto(fixture.base);
  await page.locator('.view[data-kind="global"] .note').first().waitFor();
  await page.locator('.acct.out').click();
  await page.locator(`[data-f="${signer === 'local' ? 'create' : 'extension'}"]:visible`).click();
  await page.locator('.acct:not(.out)').waitFor();
  if (signer === 'local') await page.locator('.kbox [data-f="done"]').click();
  const compose = page.locator('.view[data-kind="compose"]:visible');
  const draft = compose.locator('textarea');
  const cover = browser === 'chromium' ? await context.newPage() : undefined;
  await page.bringToFront();

  const visible = async (on) => {
    if (cover) await (on ? page : cover).bringToFront();
    else {
      // Playwright forces WebKit pages active. Exercise the real page listener
      // and Worker with both visibility properties in agreement.
      await page.evaluate((show) => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: !show });
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value: show ? 'visible' : 'hidden',
        });
        document.dispatchEvent(new Event('visibilitychange'));
      }, on);
    }
    await page.waitForFunction((show) => document.hidden !== show, on, { polling: 10 });
  };
  const until = async (predicate, message) => {
    const end = Date.now() + 15_000;
    while (!predicate() && Date.now() < end) await delay(10);
    assert.ok(predicate(), message);
  };
  let original;
  const results = [];
  try {
    for (const n of counts) {
      const body = `${name}-${n}`;
      if (!n) await draft.fill(body);
      for (let i = 0; i < n; i++) {
        await visible(false);
        if (!i)
          await until(() => !routes.reader.activeFilters().length, 'hidden read filters released');
        await visible(true);
      }
      assert.equal(await draft.inputValue(), body, 'current draft survived switching');
      const hold = n === 5 && signer === 'extension';
      const started =
        hold &&
        new Promise((resolve) => {
          requestSign = resolve;
        });
      await compose.getByRole('button', { name: 'Post', exact: true }).click();
      if (started) {
        await Promise.race([started, delay(15000, false, { ref: false })]);
        assert.ok(releaseSign, 'post reached the extension');
        await visible(false);
        releaseSign();
        await visible(true);
      }
      const next = `${name}-${counts[counts.indexOf(n) + 1] ?? 'draft'}`;
      await draft.fill(next);
      await until(() => {
        const event = posts.find((p) => p.body === body);
        return event && acknowledgments.filter((ack) => ack.id === event.id).length >= 2;
      }, 'both relays acknowledged this press');
      const wire = posts.filter((p) => p.body === body);
      const id = wire[0].id;
      await compose.locator(`.csend[data-phase="sent"][data-event="${id}"][data-ok="2"]`).waitFor();
      assert.deepEqual(wire.map((p) => p.route).sort(), ['fast', 'reader']);
      assert.ok(wire.every((p) => p.id === id));
      for (const p of wire)
        assert.ok(
          acknowledgments.some((a) => a.id === id && a.socket === p.socket && a.route === p.route),
        );
      const socket = wire.find((p) => p.route === 'reader').socket;
      original ??= socket;
      assert.equal(await draft.inputValue(), next);
      results.push({
        n,
        press: await page.evaluate(() => window.lastPress),
        signer: signed.find((p) => p.body === body),
        wire,
        acks: acknowledgments.filter((a) => a.id === id),
        socket,
      });
    }
    console.log(JSON.stringify({ name, results }));
    assert.ok(
      results.every((r) => r.socket === original),
      'post used the original configured write socket after every switch',
    );
    assert.equal(posts.length, counts.length * 2, 'one EVENT per press per relay');
    if (signer === 'extension')
      assert.equal(signed.filter((s) => s.body.startsWith(name)).length, counts.length);
  } finally {
    releaseSign?.();
    await Promise.all(context.pages().map((p) => p.close()));
  }
}
try {
  for (const browser of ['chromium', 'webkit'])
    for (const signer of ['extension', 'local'])
      await withLifecycleBrowser(browser, (context) => run(context, browser, signer));
  console.log('ok switch cycles');
} finally {
  await fixture.close();
}
