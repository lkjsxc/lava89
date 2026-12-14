// Real local signer, real draft lock, fresh origin and one loopback relay.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { withLifecycleBrowser } from './lifecycle-browser.mjs';
import { postFixture } from './smoke-post-latency-fixture.mjs';

const dist = process.env.LKJSTR_SMOKE_DIST ?? 'dist';
const file = (await readdir(dist)).find((name) => /^engine-worker-[a-f0-9]+\.js$/.test(name));
assert.ok(file);
const fixture = await postFixture(dist);
const events = [];
const accepted = [];
try {
  const routes = fixture.caseRoutes('admission', ['fast'], [], () => true, {
    wire(_route, [kind, event]) {
      if (kind === 'EVENT' && event.kind === 1) events.push([event.content, event.id]);
    },
    response(_route, [kind, id, ok]) {
      if (kind === 'OK' && ok) accepted.push(id);
    },
  });
  await withLifecycleBrowser('fallback', async (context) => {
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== fixture.base) return route.abort();
      if (url.pathname === '/test')
        return route.fulfill({ contentType: 'text/plain', body: 'test' });
      return route.continue();
    });
    const page = await context.newPage();
    await page.goto(fixture.base + '/test');
    const outcome = await page.evaluate(
      async ({ file, url }) => {
        const worker = new Worker('/' + file, { type: 'module' });
        const { port1, port2 } = new MessageChannel();
        const key = 'a1234567-89ab-cdef-0123-456789abcdef';
        const answers = [];
        const send = (frame) => port1.postMessage(frame);
        const wait = async (name, test) => {
          const until = performance.now() + 12000;
          while (performance.now() < until) {
            const index = answers.findIndex(test);
            if (index >= 0) return answers.splice(index, 1)[0];
            await new Promise((r) => setTimeout(r, 10));
          }
          throw Error('Admission deadline on ' + name);
        };
        port1.onmessage = ({ data }) => {
          if (
            ['ready', 'accounts', 'result', 'publish.signed', 'note.outbox', 'sign'].includes(
              data.t,
            )
          )
            answers.push(data);
        };
        worker.postMessage({ t: 'connect' }, [port2]);
        const relays = [{ url, read: true, write: true, search: false }];
        send({ t: 'relays', relays });
        await wait('boot', (m) => m.t === 'ready');
        send({ t: 'act', req: 'create', action: { a: 'account.add', how: 'create' } });
        await wait('local', (m) => m.t === 'result' && m.req === 'create' && m.ok);
        const account = (await wait('active', (m) => m.t === 'accounts' && m.active)).active;
        send({ t: 'relays', account, relays });
        const act = (req) =>
          send({
            t: 'act',
            req,
            action: {
              a: 'publish',
              as: account,
              what: { k: 'note', draft: { text: req }, noteKey: key },
            },
          });
        const grant = (req, token, deadline = Date.now() + 10000) =>
          send({ t: 'note.authorize', req, token, deadline });
        const prepare = async (req) => {
          act(req);
          const { admission } = await wait(req, (m) => m.admission?.req === req);
          if (admission.id || !admission.token)
            throw Error('unexpected checkpoint or missing token');
          return admission.token;
        };
        const barrier = async (waiting) => {
          send({ t: 'note.outbox', account, keys: [key] });
          const row = await wait('barrier', (m) => m.t === 'note.outbox' && !m.admission);
          if (row.keys.includes(key) === waiting || row.statuses.length)
            throw Error('incorrect intent state');
        };
        await navigator.locks.request(
          'lava89-note-delivery-v1:draft:' + account + ':' + key,
          async () => {
            for (const req of ['cancel', 'discard']) {
              act(req);
              await barrier(true);
              send(
                req === 'cancel' ? { t: 'note.cancel', req } : { t: 'note.discard', account, key },
              );
              await barrier(false);
            }
          },
        );
        const expired = await prepare('expired');
        grant('expired', expired, Date.now() - 1);
        await wait('expired', (m) => m.t === 'result' && m.req === 'expired' && !m.ok);
        await barrier(false);
        const discarded = await prepare('revoked');
        send({ t: 'note.discard', account, key });
        grant('revoked', discarded);
        await barrier(false);
        const active = await prepare('live');
        grant('live', active);
        grant('live', active);
        const signed = await wait('signature', (m) => m.t === 'publish.signed' && m.req === 'live');
        await wait('acceptance', (m) => m.t === 'result' && m.req === 'live' && m.ok);
        const unexpected = answers.filter(
          (m) => m.admission || ['sign', 'publish.signed'].includes(m.t),
        ).length;
        send({ t: 'detach' });
        worker.terminate();
        return { unexpected, id: signed.id };
      },
      { file, url: routes.writeUrls[0] },
    );
    assert.equal(outcome.unexpected, 0);
    assert.deepEqual(events, [['live', outcome.id]]);
    assert.ok(accepted.includes(outcome.id));
  });
  console.log('ok draft grant, delayed cancellation, discard, expiry and single local signature');
} finally {
  await fixture.close();
}
