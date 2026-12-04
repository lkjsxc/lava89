import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliver, fixture } from './engine-transport-fixture.mjs';

const ready = { t: 'ready', engine: 'fixture', version: 8 };

test('a frozen fallback leader retires its ports and a resumed owner rejects old callbacks', () => {
  fixture((transport, _port, state) => {
    void state.lead();
    const channel = state.channels[0], worker = state.workers[0];
    const previous = state.pairs[0].port1;
    deliver(previous, ready);
    deliver(channel, { hello: true, from: 'peer', join: 'peer-join' });
    const forwarded = state.pairs[1].port1, previousEpoch = channel.sent.at(-1).epoch;
    state.document('freeze');
    assert.ok(worker.terminated && previous.closed && forwarded.closed);
    const received = [];
    transport.listen((message) => received.push(message));
    deliver(previous, { t: 'result', req: 'old', ok: true });
    assert.deepEqual(received, []);
    state.document('resume');
    void state.lead();
    assert.notEqual(channel.sent.at(-1).epoch, previousEpoch);
    deliver(channel, { from: 'peer', epoch: previousEpoch, msg: { t: 'heartbeat' } });
    assert.equal(state.pairs.length, 3);
  }, true);
});

test('a delayed fallback grant from before freeze cannot acquire after resume', () => {
  fixture((_transport, _port, state) => {
    const retired = state.lead;
    state.document('freeze');
    state.document('resume');
    void retired();
    assert.equal(state.workers.length, 0);
    void state.lead();
    assert.equal(state.workers.length, 1);
  }, true);
});

for (const fallback of [false, true]) {
  const route = fallback ? 'dedicated' : 'shared';
  test(`repeated foreground transitions cannot keep a silent ${route} port alive`, () => {
    fixture((transport, shared, state) => {
      if (fallback) state.lead();
      const first = fallback ? state.pairs[0].port1 : shared;
      const received = [];
      transport.listen((msg) => received.push(msg));
      deliver(first, ready);
      const sub = { t: 'open', sub: 'global', query: { source: 'global' } };
      const hint = { t: 'hint', hint: { visibleSubs: ['global'], pageHidden: false } };
      transport.post(hint);
      transport.post(sub);
      for (const now of [10_000, 20_000, 30_000, 40_000, 50_000, 60_000, 70_000, 80_000]) {
        state.now = now;
        document.visibilityState = 'hidden';
        state.document('visibilitychange');
        document.visibilityState = 'visible';
        state.document('visibilitychange');
        if (now % 20_000 === 0) state.tick();
      }
      assert.equal(state.workers.length, 2, 'dead port must be replaced despite repeated wakes');
      assert.equal(first.closed, true);
      const current = fallback ? state.pairs.at(-1).port1 : state.ports.at(-1);
      deliver(current, ready);
      assert.equal(current.sent.filter((m) => m.t === 'open' && m.sub === 'global').length, 1);
      assert.ok(received.some((m) => m.t === 'reconnect'));
    }, fallback);
  });
}
