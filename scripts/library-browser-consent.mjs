import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';

export async function checkConsent(page, signer, until) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const url = 'ws://127.0.0.1:' + server.address().port + '/consent';
  const config = { url, pubkey: signer.pubkey };
  const sent = [];
  let current, connections = 0;
  server.on('connection', socket => {
    current = socket;
    const send = (...frame) => socket.send(JSON.stringify(frame));
    send('AUTH', 'socket-' + ++connections);
    let authorized = false;
    socket.on('message', raw => {
      const [type, id] = JSON.parse(raw);
      if (type === 'AUTH') {
        sent.push(id.tags[1][1]);
        authorized = true;
        send('OK', id.id, true, '');
      } else if (type === 'REQ') {
        if (authorized) send('EOSE', id);
        else send('CLOSED', id, 'auth-required: fixture');
      } else if (type === 'EVENT') send('OK', id.id, false, 'auth-required: write');
    });
  });
  try {
    await page.exposeFunction('consentSign', event => signer.sign(event));
    await page.exposeFunction('waitForIdleClose', () => until(() => !server.clients.size, 'idle close'));
    const post = signer.sign({ kind: 1, tags: [], content: 'fixture', created_at: Math.floor(Date.now()/1000) });
    const memory = await page.evaluate(async ({ url, pubkey, post }) => {
      let calls = 0;
      const auth = { pubkey, async signEvent() { calls++; return null; } };
      const c = createClient({ relays: [url], auth });
      const read = async client => (await client.queryDetailed({ kinds: [1] })).relays[0];
      const results = [];
      try {
        results.push(await read(c));
        await waitForIdleClose();
        results.push(await read(c));
        await c.setRelays([]);
        await c.setRelays([url + '/#alias']);
        results.push(await read(c));
        const write = (await c.publish(post)).relays[0];
        if (write.ok || write.message !== 'authentication-declined' || calls !== 1) {
          throw Error('repeat prompt or lost write refusal');
        }
      } finally { await c.close(); }
      const fresh = createClient({ relays: [url], auth });
      try { results.push(await read(fresh)); } finally { await fresh.close(); }
      return { calls, results };
    }, { ...config, post });
    assert.deepEqual(memory, { calls: 2, results: Array(4).fill({ url, status: 'closed', cause: 'auth-declined' }) });
    assert.ok(connections >= 4);
    assert.deepEqual(sent, []);

    const retry = await page.evaluate(async ({ url, pubkey }) => {
      let calls = 0;
      const c = createClient({ relays: [url], auth: { pubkey, signEvent(event) {
        switch (++calls) {
          case 1: throw Error('sync');
          case 2: return Promise.reject(Error('async'));
          case 3: return consentSign(event).then(e => ({ ...e, sig: '0'.repeat(128) }));
          default: return consentSign(event);
        }
      } } });
      const results = [];
      try {
        for (let i = 0; i < 4; i++) {
          if (i) { await c.setRelays([]); await c.setRelays([url]); }
          results.push((await c.queryDetailed({ kinds: [1] })).relays[0]);
        }
        return { calls, results };
      } finally { await c.close(); }
    }, config);
    assert.deepEqual(retry, { calls: 4, results: [
      ...Array(3).fill({ url, status: 'closed', cause: 'auth-failed' }), { url, status: 'eose' },
    ] });
    assert.equal(sent.length, 1);

    for (const action of ['rotate', 'unsubscribe', 'disconnect', 'close', 'fatal', 'messageerror']) {
      sent.length = 0;
      await page.evaluate(({ url, pubkey }) => {
        const state = window.held = { calls: 0, active: 0, peak: 0, aborts: 0 };
        const Native = window.Worker;
        window.Worker = class extends Native {
          constructor(...args) { super(...args); state.worker = this; }
        };
        try {
          state.client = createClient({ relays: [url], auth: { pubkey, async signEvent(event, { signal }) {
            state.peak = Math.max(state.peak, ++state.active);
            try {
              if (++state.calls === 1) {
                state.first = event;
                signal.addEventListener('abort', () => state.aborts++);
                // Deliberately ignore abort until the test releases this call.
                return await new Promise(resolve => { state.release = resolve; });
              }
              return await consentSign(event);
            } finally { state.active--; }
          } } });
        } finally { window.Worker = Native; }
        state.sub = state.client.subscribe({ kinds: [1] }, { onEvent() {} });
      }, config);
      try {
        await until(() => page.evaluate(() => !!held.release), action + ' signer');
        if (action === 'rotate') current.send(JSON.stringify(['AUTH', 'replacement']));
        if (action === 'disconnect') current.terminate();
        if (action === 'unsubscribe') await page.evaluate(() => held.sub.close());
        if (action === 'close') await page.evaluate(() => held.client.close());
        if (action === 'fatal') await page.evaluate(() =>
          held.worker.dispatchEvent(new MessageEvent('message', { data: { t: 'fatal', message: 'fixture' } })));
        // Chromium dispatches messageerror but lacks the onmessageerror property.
        if (action === 'messageerror') await page.evaluate(() =>
          held.worker.dispatchEvent(new MessageEvent('messageerror')));
        await until(() => page.evaluate(() => held.aborts === 1), action + ' abort');
        const stopped = ['close', 'fatal', 'messageerror'].includes(action);
        if (action === 'rotate') {
          const pending = await page.evaluate(async () =>
            (await held.client.queryDetailed({ kinds: [1] }, { timeout: 1000 })).relays[0]);
          assert.deepEqual(pending, { url, status: 'timeout', cause: 'auth-pending' });
        }
        assert.deepEqual(sent, []);
        const result = await page.evaluate(async ({ action, stopped }) => {
          const late = action === 'rotate' || action === 'disconnect' ? await consentSign(held.first) : null;
          held.release(late);
          const answer = stopped ? null : (await held.client.queryDetailed({ kinds: [1] })).relays[0];
          const { calls, peak, aborts } = held;
          return { answer, calls, peak, aborts };
        }, { action, stopped });
        assert.deepEqual(result, {
          answer: stopped ? null : { url, status: 'eose' }, calls: stopped ? 1 : 2, peak: 1, aborts: 1,
        }, action);
        assert.deepEqual(sent, stopped ? [] : [action === 'rotate' ? 'replacement' : 'socket-' + connections]);
      } finally {
        await page.evaluate(async () => { await held.client.close(); delete window.held; });
      }
    }
  } finally {
    for (const socket of server.clients) socket.terminate();
    await new Promise(resolve => server.close(resolve));
  }
}
