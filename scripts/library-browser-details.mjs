import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';

export async function checkDetails(page, note, signer) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const root = 'ws://127.0.0.1:' + server.address().port;
  const signed = [], sent = [], reads = [], writes = [];
  let generation = 0;
  await page.exposeFunction('authSign', event => {
    signed.push(event);
    return signer.sign(event);
  });
  server.on('connection', (socket, request) => {
    const path = request.url;
    const send = (...frame) => socket.send(JSON.stringify(frame));
    const challenge = path === '/rotate' ? 'rotate-' + ++generation : path;
    let authorized = false;
    send('AUTH', challenge);
    socket.on('message', raw => {
      const [type, id, ...filters] = JSON.parse(raw);
      if (type === 'AUTH') {
        sent.push({ path, challenge, event: id });
        if (path === '/noack') return;
        if (path === '/reject') return send('OK', id.id, false, 'authentication-failed');
        authorized = true;
        send('OK', id.id, true, '');
      } else if (type === 'EVENT') {
        writes.push({ path, id: id.id });
        send('OK', id.id, authorized, authorized ? '' : 'auth-required: write');
      } else if (type === 'REQ') {
        reads.push({ path, filters });
        if (path === '/silent') return;
        if (path === '/deny') return send('CLOSED', id, 'blocked: fixture');
        if (path === '/drop' || path === '/limit') send('EVENT', id, note);
        if (path === '/drop') return socket.close();
        if (!authorized && (path.startsWith('/serial') ||
            ['/rotate', '/refuse', '/off', '/held', '/noack', '/reject'].includes(path))) {
          return send('CLOSED', id, 'auth-required: read');
        }
        if (challenge === 'rotate-1') return socket.close();
        send('EOSE', id);
      }
    });
  });
  try {
    const mixed = await page.evaluate(async root => {
      const relays = ['/ok', '/deny', '/drop', '/silent'].map(path => root + path);
      const c = createClient({ relays });
      try {
        await c.ready;
        return await c.queryDetailed([{ kinds: [1] }, { kinds: [2] }], { timeout: 1500 });
      } finally { await c.close(); }
    }, root);
    assert.deepEqual(mixed.events, [note]);
    assert.deepEqual(mixed.relays, [
      { url: root + '/ok', status: 'eose' },
      { url: root + '/deny', status: 'closed', cause: 'refused', reason: 'blocked: fixture' },
      { url: root + '/drop', status: 'disconnected', cause: 'connection-lost' },
      { url: root + '/silent', status: 'timeout', cause: 'no-answer' },
    ]);
    assert.ok(reads.some(r => r.path === '/ok' && r.filters.length === 2));
    for (const local of [false, true]) {
      const capped = await page.evaluate(async ({ root, local }) => {
        const c = createClient({ relays: [root + '/limit'] });
        try {
          return await c.queryDetailed({ kinds: [1], limit: local ? 10 : 1 }, local ? { maxEvents: 1 } : {});
        } finally { await c.close(); }
      }, { root, local });
      assert.deepEqual(capped, { events: [note], relays: [
        { url: root + '/limit', status: 'truncated', cause: local ? 'event-cap' : 'page-full' },
      ] });
    }
    const pubkey = signer.pubkey;
    const refusal = await page.evaluate(async ({ root, pubkey }) => {
      const results = [];
      for (const optIn of [false, true]) {
        let calls = 0;
        const signer = { getPublicKey: async () => pubkey, signEvent: async () => { calls++; throw Error('private'); } };
        const auth = optIn ? { pubkey, signEvent: signer.signEvent } : undefined;
        const c = createClient({ relays: [root + (optIn ? '/refuse' : '/off')], signer, auth });
        try {
          const result = await c.queryDetailed({ kinds: [1] });
          results.push([calls, result.relays[0]]);
        } finally { await c.close(); }
      }
      return results;
    }, { root, pubkey });
    assert.deepEqual(refusal, [
      [0, { url: root + '/off', status: 'closed', cause: 'auth-required', reason: 'auth-required: read' }],
      [1, { url: root + '/refuse', status: 'closed', cause: 'auth-failed' }],
    ]);
    assert.deepEqual(sent, []);
    const rounds = await page.evaluate(async ({ root, pubkey }) => {
      const c = createClient({ relays: [root + '/rotate', root + '/bare'], auth: { pubkey, signEvent: authSign } });
      const states = [];
      try {
        for (let i = 0; i < 2; ++i) {
          const answer = await c.queryDetailed({ kinds: [1] });
          states.push(answer.relays.map(r => r.status));
        }
      } finally { await c.close(); }
      return states;
    }, { root, pubkey });
    assert.deepEqual(rounds, [['disconnected', 'eose'], ['eose', 'eose']]);
    assert.deepEqual(sent.map(r => r.challenge), ['rotate-1', 'rotate-2']);
    const post = signer.sign({ kind: 1, tags: [], content: 'fixture', created_at: Math.floor(Date.now()/1000) });
    const result = await page.evaluate(async ({ root, post, pubkey }) => {
      const c = createClient({ relays: [root + '/write'], auth: { pubkey, signEvent: authSign } });
      try { return await c.publish(post); } finally { await c.close(); }
    }, { root, post, pubkey });
    assert.equal(result.relays[0].ok, true);
    assert.deepEqual(writes, Array(2).fill({ path: '/write', id: post.id }));
    assert.equal(sent.length, 3);
    const serial = await page.evaluate(async ({ root, pubkey }) => {
      let active = 0, peak = 0, calls = 0;
      const relays = [1, 2, 3].map(n => root + '/serial' + n);
      const c = createClient({ relays, auth: { pubkey, async signEvent(event) {
        calls++;
        peak = Math.max(peak, ++active);
        try {
          await new Promise(resolve => setTimeout(resolve, 100));
          return await authSign(event);
        } finally { active--; }
      } } });
      try {
        const answer = await c.queryDetailed({ kinds: [1] });
        return { peak, calls, statuses: answer.relays.map(r => r.status) };
      } finally { await c.close(); }
    }, { root, pubkey });
    assert.deepEqual(serial, { peak: 1, calls: 3, statuses: ['eose', 'eose', 'eose'] });

    const deadlines = await page.evaluate(async ({ root, pubkey }) => {
      const results = [];
      for (const path of ['/held', '/noack', '/reject']) {
        const signEvent = path === '/held' ? () => new Promise(() => {}) : authSign;
        const c = createClient({ relays: [root + path], auth: { pubkey, signEvent } });
        try {
          await c.ready;
          const answer = await c.queryDetailed({ kinds: [1] }, { timeout: 1500 });
          results.push(answer.relays[0]);
        } finally { await c.close(); }
      }
      return results;
    }, { root, pubkey });
    assert.deepEqual(deadlines, [
      { url: root + '/held', status: 'timeout', cause: 'auth-pending' },
      { url: root + '/noack', status: 'timeout', cause: 'no-answer' },
      { url: root + '/reject', status: 'closed', cause: 'auth-rejected', reason: 'authentication-failed' },
    ]);
    assert.equal(signed.length, sent.length);
    for (const [index, { path, challenge, event }] of sent.entries()) {
      assert.equal(event.kind, 22242);
      assert.equal(event.pubkey, pubkey);
      assert.deepEqual(event.tags, [['relay', root + path], ['challenge', challenge]]);
      assert.deepEqual(signed[index].tags, event.tags);
    }
  } finally {
    for (const socket of server.clients) socket.terminate();
    await new Promise(resolve => server.close(resolve));
  }
}
