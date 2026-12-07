import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { setupLifecyclePage, withLifecycleBrowser } from './lifecycle-browser.mjs';
import { postFixture } from './smoke-post-latency-fixture.mjs';

const idleMs = Number(process.env.LKJSTR_POST_IDLE_MS ?? 0);
const fixture = await postFixture(process.env.LKJSTR_SMOKE_DIST ?? 'dist');

function checkpoint(page, account, id) {
  return page.evaluate(
    ([account, id]) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('lkjstr-wasm');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('kv');
          const stored = tx.objectStore('kv').get(`note-outbox:${account}`);
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
          tx.oncomplete = () => {
            db.close();
            resolve(
              JSON.parse(stored.result ?? '[]').find((row) => row.event?.id === id)?.event?.sig,
            );
          };
        };
      }),
    [account, id],
  );
}

try {
  await withLifecycleBrowser('fallback', async (context) => {
    const body = 'First note after the publisher host has been idle';
    const first = Promise.withResolvers();
    const release = Promise.withResolvers();
    const written = Promise.withResolvers();
    const signed = [],
      events = [],
      accepted = [];
    let signRequests = 0;
    const routes = fixture.caseRoutes('idle-post', ['late'], [], body, {
      lateMs: 2000,
      seedWriters: true,
      wire(_route, [type, event]) {
        if (type === 'EVENT' && event.kind === 1 && event.content === body) {
          events.push(event);
          written.resolve(event);
        }
      },
      response(_route, [type, id, ok]) {
        if (type === 'OK' && ok && events.some((event) => event.id === id)) accepted.push(id);
      },
    });
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === fixture.base ? route.continue() : route.abort(),
    );
    await setupLifecyclePage(context, 'fallback', routes.writeUrls[0], fixture.pubkey);
    await context.exposeFunction('fixtureSign', async (event) => {
      const note = event.kind === 1 && event.content === body;
      if (note && ++signRequests === 1) {
        first.resolve();
        await release.promise;
      }
      const result = await fixture.sign(event);
      if (note) signed.push(result);
      return result;
    });
    await context.addInitScript(() => {
      window.postWorkerStarts = 0;
      window.Worker = new Proxy(window.Worker, {
        construct(target, args, newTarget) {
          const worker = Reflect.construct(target, args, newTarget);
          if (/\/engine-worker-[a-f0-9]+\.js$/.test(new URL(args[0], location.href).pathname))
            window.postWorkerStarts++;
          return worker;
        },
      });
      window.postSawOffline = false;
      new MutationObserver(() => {
        const compose = document.querySelector('.view[data-kind="compose"]');
        if (compose?.textContent.includes('You are offline')) window.postSawOffline = true;
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    const host = await context.newPage();
    await host.goto(fixture.base);
    await host.locator('.view[data-kind="global"] .note').first().waitFor();
    assert.equal(await host.evaluate(() => window.postWorkerStarts), 1);
    await host.locator('.acct.out').click();
    await host.locator('[data-f="extension"]:visible').click();
    await host.locator('.acct:not(.out)').waitFor();

    const page = await context.newPage();
    await page.goto(fixture.base);
    await page.bringToFront();
    await page.locator('.view[data-kind="global"] .note').first().waitFor();
    const compose = page.locator('.view[data-kind="compose"]:visible');
    await compose.locator('textarea').fill(body);
    await host.waitForFunction(() => document.hidden);
    const idleStart = performance.now();
    if (idleMs) await delay(idleMs);
    assert.equal(await page.evaluate(() => window.postWorkerStarts), 0);
    await compose.getByRole('button', { name: 'Post', exact: true }).click();
    const idleElapsed = Math.round(performance.now() - idleStart);
    try {
      await Promise.race([
        first.promise,
        delay(5000, undefined, { ref: false }).then(() => {
          throw Error('first signer request missing');
        }),
      ]);
      const cdp = await context.newCDPSession(host);
      await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
      await page.waitForFunction(() => window.postWorkerStarts === 1, undefined, { timeout: 5000 });
      // The page signer cannot dismiss an old extension prompt. Finish it now
      // so the replacement request can use the same physical signer slot.
      release.resolve();
      const event = await Promise.race([
        written.promise,
        delay(12_000, undefined, { ref: false }).then(async () => {
          const state = await page.evaluate(() => ({
            online: navigator.onLine,
            startedWorkers: window.postWorkerStarts,
            sawOffline: window.postSawOffline,
          }));
          const id = signed[0]?.id;
          const checkpointed = Boolean(id && (await checkpoint(page, fixture.pubkey, id)));
          const evidence = {
            idleElapsed,
            signRequests,
            events: events.length,
            checkpointed,
            ...state,
          };
          throw Error(
            `note never reached its writer. ${JSON.stringify(evidence)}\n${await compose.innerText()}`,
          );
        }),
      ]);
      assert.equal(await checkpoint(page, fixture.pubkey, event.id), event.sig);
      const sent = compose.locator('.csend[data-phase="sent"]');
      await sent.waitFor({ timeout: 15_000 });
      assert.equal(signRequests, 2);
      assert.equal(events.length, 1);
      assert.deepEqual(events[0], signed[1]);
      assert.deepEqual(accepted, [events[0].id]);
      assert.equal(await sent.getAttribute('data-event'), events[0].id);
      const status = await page.evaluate(() => ({
        online: navigator.onLine,
        offline: window.postSawOffline,
      }));
      assert.deepEqual(status, { online: true, offline: false });
      console.log(
        JSON.stringify({
          idleElapsed,
          signRequests,
          events: events.length,
          id: event.id,
          checkpointed: true,
          ...status,
        }),
      );
      console.log('ok first note survives dedicated Worker handoff');
    } finally {
      release.resolve();
    }
  });
} finally {
  await fixture.close();
}
