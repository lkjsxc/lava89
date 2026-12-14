import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFollowCare } from '../web/src/engine/client-follow-care.ts';

const query = { kind: 'recovery', mode: 'cacheOnly' };
const state = (sequence, update, req = 'fc1') => ({
  t: 'follow-care.state', req, generation: '9007199254740993', accountEpoch: '2',
  sequence, asOfMs: 123, update,
});

function setup(t) {
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  globalThis.window = new EventTarget();
  const lifetime = new AbortController();
  t.after(() => {
    lifetime.abort();
    delete globalThis.window;
    delete globalThis.document;
  });
  const sent = [], received = [], lost = [];
  const care = createFollowCare({ post: m => sent.push(m) }, lifetime.signal);
  care.receive({ t: 'ready', version: 33, engine: 'rust-wasm-shared' });
  care.receive({ t: 'accounts', active: 'a' });
  const start = () => care.start(query, m => received.push(m), reason => lost.push(reason));
  const close = start();
  care.receive(state(0, { kind: 'started', account: 'a' }));
  care.receive(state(1, { kind: 'recoveryChunk' }));
  return { care, start, close, sent, received, lost };
}

for (const outcome of ['active', 'completeBounded', 'partial']) {
  test(`one loss clears ${outcome} evidence and fences queued messages`, t => {
    const { care, start, close, sent, received, lost } = setup(t);
    if (outcome !== 'active') care.receive(state(2, { kind: 'finished', outcome: { kind: outcome } }));
    const before = [...received];
    const control = state(before.length, { kind: 'revoked' });
    care.receive(control);
    care.receive(control);
    care.receive(state(before.length, { kind: 'recoveryChunk' }));
    close();
    assert.deepEqual(received, before);
    assert.deepEqual(lost, ['revoked']);
    assert.deepEqual(sent, [{ t: 'follow-care.start', req: 'fc1', query }]);
    start();
    care.receive(control);
    care.receive(before[1]);
    const next = state(0, { kind: 'started', account: 'a' }, 'fc2');
    care.receive(next);
    assert.deepEqual(received, [...before, next]);
    assert.deepEqual(lost, ['revoked']);
  });
}

for (const kind of ['completeBounded', 'partial', 'failed', 'cancelled']) {
  test(`close after ${kind} releases any remaining scope exactly once`, t => {
    const { care, close, sent, lost, received } = setup(t);
    care.receive(state(2, { kind: 'finished', outcome: { kind } }));
    care.receive(state(3, { kind: 'recoveryChunk' }));
    close();
    close();
    care.receive(state(3, { kind: 'revoked' }));
    assert.deepEqual(sent.slice(1), ['failed', 'cancelled'].includes(kind)
      ? [] : [{ t: 'follow-care.cancel', req: 'fc1' }]);
    assert.deepEqual(lost, []);
    assert.equal(received.length, 3);
  });
}
