import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { workerBoot } from './engine-harness-boot.mjs';
import { signerEpochInBudget } from './engine-upload-review.mjs';

test('upload clock advances with or without a reply port', async () => {
  const self = {};
  const source = workerBoot('/worker.js', 'http://localhost');
  const dependency = "import init, { start } from './lava89_engine.js';";
  assert.ok(source.includes(dependency));
  // Exercise the emitted handler with only the WASM dependency replaced.
  const boot = source.replace(dependency, `
    const init = async () => {};
    const start = () => { self.onmessage = () => {}; return {}; };
  `);
  await runInNewContext(`(async () => { ${boot} })()`, { self });
  self.onmessage({ data: { t: 'test.uploadClock', ms: 100 }, ports: [] });
  assert.equal(self.__lava89TestDeadlineOffsetMs, 100);
  const replies = [];
  self.onmessage({
    data: { t: 'test.uploadClock', ms: 25 },
    ports: [{ postMessage: value => replies.push(value), close: () => replies.push('closed') }],
  });
  assert.deepEqual(replies, [true, 'closed']);
  assert.equal(self.__lava89TestDeadlineOffsetMs, 125);
});

test('upload review rejects zero, stale, future and non-integer signer epochs', () => {
  const now = 1_800_000_000_000;
  for (const epoch of [now - 5000, now, now + 10_000])
    assert.equal(signerEpochInBudget(epoch, now), true);
  for (const epoch of [0, now - 5001, now + 10_001, now + 0.5, NaN, undefined])
    assert.equal(signerEpochInBudget(epoch, now), false);
});

// Connection counts alone cannot distinguish discovered routes from replacement of a shared socket.
const { EventEmitter } = await import('node:events');
const { traceSockets, preservesSocket } = await import('./engine-socket-trace.mjs');
function socketFixture() {
  const server = new EventEmitter(), trace = traceSockets(server);
  const open = path => {
    const socket = new EventEmitter();
    server.emit('connection', socket, { url: path });
    socket.emit('message', JSON.stringify(['REQ', 'feed', { kinds: [1] }]));
    return socket;
  };
  const original = open('/');
  return { trace, open, original, before: trace.snapshot() };
}

test('a second advertised relay preserves the original shared socket', () => {
  const fixture = socketFixture();
  fixture.open('/remote-owner');
  const after = fixture.trace.snapshot();
  assert.equal(after.filter(record => record.closedAt === null).length, 2);
  assert.equal(fixture.trace.connected('/'), 1);
  assert.equal(preservesSocket(fixture.before, after, '/'), true);
});

test('closing and reopening between samples fails despite a final count of one', () => {
  const fixture = socketFixture();
  fixture.original.emit('close');
  fixture.open('/');
  assert.equal(fixture.trace.connected('/'), 1);
  assert.equal(preservesSocket(fixture.before, fixture.trace.snapshot(), '/'), false);
  assert.equal(fixture.before[0].closedAt, null, 'the original observation is immutable');
});

test('a same-relay duplicate fails even if it closes before the next sample', () => {
  const fixture = socketFixture();
  const duplicate = fixture.open('/');
  assert.equal(fixture.trace.connected('/'), 2);
  assert.equal(preservesSocket(fixture.before, fixture.trace.snapshot(), '/'), false);
  duplicate.emit('close');
  assert.equal(fixture.trace.connected('/'), 1);
  assert.equal(preservesSocket(fixture.before, fixture.trace.snapshot(), '/'), false);
});

test('an unchanged idle socket does not prove another tab kept its wants', () => {
  const fixture = socketFixture();
  fixture.original.emit('message', JSON.stringify(['CLOSE', 'feed']));
  assert.equal(fixture.trace.connected('/'), 1);
  assert.equal(preservesSocket(fixture.before, fixture.trace.snapshot(), '/'), false);
});
