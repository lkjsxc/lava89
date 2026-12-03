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
