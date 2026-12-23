// First-use behavior: a silent relay must not hide answers, and mistakes must explain themselves.
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { actor, relay } from './library-browser-relay.mjs';

export async function checkFirstUse(browser, base, name) {
  const author = actor();
  const note = author.sign({ kind: 1, created_at: 1, tags: [], content: 'stored' });
  const good = await relay([note]), refusing = await relay([], false);
  const silent = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise(yes => silent.once('listening', yes));
  const quiet = 'ws://127.0.0.1:' + silent.address().port + '/';
  const page = await browser.newPage();
  try {
    await page.goto(base);
    await page.waitForFunction(() => typeof window.createClient === 'function');
    const signed = author.sign({ kind: 1, created_at: 2, tags: [], content: 'new' });
    const got = await page.evaluate(async ({ relays, signed }) => {
      const client = window.createClient({ relays });
      const eose = [];
      await new Promise(done => client.subscribe({ kinds: [1] }, {
        eoseTimeout: 600, onEvent() {}, onEose: info => { eose.push(info); done(); },
      }));
      const start = performance.now(), answers = [];
      const result = await client.publish(signed, {
        timeout: 1500, onResult: r => answers.push({ ...r, ms: performance.now() - start }),
      });
      const total = performance.now() - start;
      const message = async run => { try { await run(); return 'no error'; } catch (e) { return e.message; } };
      const errors = {
        npub: await message(() => client.query({ authors: ['npub1xyz'] })),
        field: await message(() => client.query({ kind: 1 })),
        seconds: await message(() => client.query({ since: Date.now() })),
        callback: await message(() => client.subscribe({ kinds: [1] })),
        signer: await message(() => client.publish({ kind: 1, created_at: 1, tags: [], content: '' })),
        relays: await message(() => window.createClient({})),
      };
      const declined = [];
      for (const reason of [new Error('User rejected'), 'denied', { message: 'object' }, undefined]) {
        const signing = window.createClient({ relays, signer: { getPublicKey: async () => signed.pubkey, signEvent: () => Promise.reject(reason) } });
        try { await signing.publish({ kind: 1, created_at: 1, tags: [], content: '' }); } catch (e) {
          declined.push([e instanceof Error, e.code, e.message, e.cause === reason]);
        }
        await signing.close();
      }
      await client.close();
      return { eose, answers, result, total, errors, declined };
    }, { relays: [good.url, refusing.url, quiet], signed });
    assert.deepEqual(got.eose, [{ complete: false }]);
    assert.deepEqual(got.answers.map(a => a.url).sort(), [good.url, refusing.url, quiet].sort());
    assert.equal(got.answers.at(-1).url, quiet);
    assert.equal(got.answers.at(-1).message, 'timeout');
    assert.ok(got.answers.slice(0, 2).every(a => a.ms < 1000), 'answers waited for the silent relay');
    assert.ok(got.total >= 1400 && got.total < 4000, 'publish timeout: ' + got.total);
    assert.equal(got.result.relays.length, 3);
    assert.match(got.errors.npub, /lava89lib\/nip19/);
    assert.match(got.errors.field, /Unknown filter field "kind"/);
    assert.match(got.errors.seconds, /seconds, not milliseconds/);
    assert.match(got.errors.callback, /onEvent/);
    assert.match(got.errors.signer, /window\.nostr/);
    assert.match(got.errors.relays, /array of relay URLs/);
    assert.deepEqual(got.declined, ['User rejected', 'denied', 'object', 'no reason given']
      .map(reason => [true, 'signer-failed', 'The signer did not sign: ' + reason, true]));
    console.log('ok ' + name + ' first use: prompt per-relay answers, bounded EOSE, clear errors');
  } finally {
    await page.close();
    await good.close(); await refusing.close();
    for (const socket of silent.clients) socket.terminate();
    await new Promise(yes => silent.close(yes));
  }
}
