import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliver, fixture } from './engine-transport-fixture.mjs';

const ready = { t: 'ready', engine: 'fixture', version: 8 };
const quiet = (run) => {
  const error = console.error, logged = [];
  console.error = (line) => logged.push(line);
  try { run(logged); } finally { console.error = error; }
};

for (const fallback of [false, true]) {
  const route = fallback ? 'dedicated' : 'shared';
  test(`a stopped ${route} engine is replaced at once, then with backoff`, () => quiet((logged) => {
    fixture((transport, shared, state) => {
      if (fallback) state.lead();
      const current = () => (fallback ? state.pairs.at(-1).port1 : state.ports.at(-1));
      const received = [];
      transport.listen((msg) => received.push(msg));
      deliver(fallback ? state.pairs[0].port1 : shared, ready);
      transport.post({ t: 'open', sub: 'global', query: { source: 'global' } });
      deliver(current(), { t: 'engine.stopped', reason: 'RuntimeError: unreachable' });
      assert.match(logged[0], /engine stopped: RuntimeError: unreachable/);
      assert.ok(!received.some((m) => m.t === 'engine.stopped'));
      assert.equal(state.workers.length, 1);
      state.advance(100);
      assert.equal(state.workers.length, 2, 'fresh engine after the first stop');
      assert.ok(received.some((m) => m.t === 'reconnect'));
      deliver(current(), ready);
      assert.equal(current().sent.filter((m) => m.t === 'open' && m.sub === 'global').length, 1);
      // A second stop inside a minute waits a second, a third four.
      deliver(current(), { t: 'engine.stopped', reason: 'again' });
      state.advance(999);
      assert.equal(state.workers.length, 2);
      state.advance(1);
      assert.equal(state.workers.length, 3);
      deliver(current(), { t: 'engine.stopped', reason: 'again' });
      state.advance(3_999);
      assert.equal(state.workers.length, 3);
      state.advance(1);
      assert.equal(state.workers.length, 4);
      transport.close();
    }, fallback);
  }));
}

test('a delayed stop cannot retire an independently recovered generation', () => quiet(() =>
  fixture((_transport, first, state) => {
    deliver(first, ready);
    deliver(first, { t: 'engine.stopped', reason: 'stopped' });
    state.workers[0].onerror();
    deliver(state.ports[1], ready);
    state.advance(200);
    assert.equal(state.workers.length, 2);
  })));
