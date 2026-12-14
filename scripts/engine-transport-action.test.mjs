import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliver, fixture, hello, welcome } from './engine-transport-fixture.mjs';

const ready = { t: 'ready', engine: 'fixture', version: 30 };
const act = (req, kind = 'note') => ({
  t: 'act', req, action: { a: 'publish', as: 'account',
    what: kind === 'note' ? { k: 'note', draft: { text: 'retained draft' } } : { k: kind, id: 'target' } },
});
const actions = (port) => port.sent.filter((msg) => msg.t === 'act').map(({ req, action }) => ({ req, action }));
const probe = (port) => port.sent.findLast((msg) => msg.t === 'heartbeat' && msg.probe !== undefined);

test('local writes wait for the matching runtime heartbeat', () => fixture((transport, port, state) => {
  deliver(port, ready);
  state.advance(501);
  const press = act('note');
  transport.post(press);
  press.action.what.draft.text = 'next edit';
  const reply = probe(port);
  transport.post(act('reaction', 'reaction'));
  transport.post(act('note'));
  assert.deepEqual(actions(port), []);
  deliver(port, { t: 'heartbeat' });
  deliver(port, { ...reply, probe: reply.probe + 1 });
  assert.deepEqual(actions(port), []);
  deliver(port, reply);
  deliver(port, reply);
  state.advance(500);
  assert.equal(state.ports.length, 1);
  assert.deepEqual(actions(port), [act('note'), act('reaction', 'reaction')].map(({ req, action }) => ({ req, action })));
}));

test('loader heartbeats cannot strand a draft or send it after the start deadline', () =>
  fixture((transport, port, state) => {
    const received = [];
    transport.listen((msg) => received.push(msg));
    transport.post(act('expired'));
    deliver(port, { t: 'heartbeat' });
    state.advance(15_000);
    assert.deepEqual(received, [{ t: 'result', req: 'expired', ok: false, error: { code: 'internal' } }]);
    deliver(port, ready);
    assert.deepEqual(actions(port), []);
    state.advance(501);
    transport.post(act('retry'));
    deliver(port, probe(port));
    state.advance(65_000); // A dispatched note remains the Worker's responsibility.
    assert.deepEqual(actions(port).map(({ req }) => req), ['retry']);
    assert.equal(received.filter((msg) => msg.t === 'result').length, 1);
  }));

test('a replacement that never becomes ready releases a note held before dispatch', () =>
  fixture((transport, first, state) => {
    deliver(first, ready);
    const received = [];
    transport.listen((msg) => received.push(msg));
    state.advance(501);
    transport.post(act('expired'));
    state.silence();
    const current = state.ports[1];
    deliver(current, { t: 'heartbeat' });
    state.advance(14_500);
    assert.equal(received.filter((msg) => msg.t === 'result').at(-1)?.req, 'expired');
    deliver(current, ready);
    assert.deepEqual(actions(first), []);
    assert.deepEqual(actions(current), []);
  }));

test('a late ready cannot dispatch an expired note before resumed timers run', () =>
  fixture((transport, port, state) => {
    const received = [];
    transport.listen((msg) => received.push(msg));
    transport.post(act('expired'));
    state.now = 65_000;
    deliver(port, ready);
    assert.deepEqual(actions(port), []);
    assert.equal(received.find((msg) => msg.t === 'result')?.req, 'expired');
    state.advance(1);
    assert.equal(received.filter((msg) => msg.t === 'result').length, 1);
  }));

for (const fallback of [false, true]) {
  test(`an unresponsive ${fallback ? 'dedicated' : 'shared'} port forwards only writes held before dispatch`, () =>
    fixture((transport, shared, state) => {
      if (fallback) state.lead();
      const first = fallback ? state.pairs[0].port1 : shared;
      const results = [];
      transport.listen((message) => { if (message.t === 'result') results.push(message); });
      deliver(first, ready);
      transport.post(act('already-sent'));
      state.advance(501);
      const held = act('draft');
      transport.post(held);
      const staleReply = probe(first);
      state.silence();
      assert.equal(first.closed, true);
      assert.equal(state.workers.length, 2);
      assert.deepEqual(results.map(({ req, error }) => [req, error.code]), [['already-sent', 'offline']]);
      const current = fallback ? state.pairs[1].port1 : state.ports[1];
      deliver(first, staleReply);
      deliver(current, { t: 'heartbeat' });
      assert.deepEqual(actions(current), []);
      deliver(current, ready);
      assert.deepEqual(actions(current), [{ req: held.req, action: held.action }]);
      assert.deepEqual(actions(first).map(({ req }) => req), ['already-sent']);
      state.advance(500);
      assert.equal(state.workers.length, 2);
    }, fallback));
}

test('a visible open recovers a port and restores the keyed window once', () =>
  fixture((transport, first, state) => {
    deliver(first, ready);
    const saved = { t: 'open', sub: 'saved', query: { source: 'global' } };
    transport.post(saved);
    deliver(first, probe(first));
    const window = { t: 'window', sub: 'saved', anchor: { key: 'reading' } };
    transport.post(window);
    const opened = { t: 'open', sub: 'current', query: { source: 'global' } };
    transport.post(opened);
    state.silence();
    const current = state.ports[1];
    deliver(current, ready);
    assert.deepEqual(current.sent, [{ ...saved, window }, opened]);
  }));

test('a follower asks its current leader for one new forwarded port', () =>
  fixture((transport, _shared, state) => {
    const channel = state.channels[0];
    const client = hello(channel).from;
    welcome(channel, 'current');
    deliver(channel, { to: client, epoch: 'current', msg: ready });
    state.advance(501);
    transport.post(act('draft'));
    state.silence();
    const replacement = hello(channel);
    assert.equal(replacement.replace, 'current');
    state.document('visibilitychange');
    assert.equal(hello(channel), replacement);
    welcome(channel, 'current', replacement);
    deliver(channel, { to: client, epoch: 'current', msg: ready });
    assert.deepEqual(channel.sent.filter((m) => m.msg?.t === 'act').map((m) => m.msg.req), ['draft']);
  }, true));

for (const stage of ['awaiting signature', 'signature sent', 'signing cancelled']) {
  test(`a long-idle follower changes host with the note ${stage}`, () =>
    fixture((transport, _shared, state) => {
      const channel = state.channels[0];
      const client = hello(channel).from;
      const incoming = (epoch, msg) => deliver(channel, { to: client, epoch, msg });
      welcome(channel, 'former');
      incoming('former', ready);
      const received = [];
      transport.listen((msg) => received.push(msg));
      state.now = 125_000;
      state.document('visibilitychange');
      const press = act('first-note');
      press.action.what.noteKey = '01234567-89ab-cdef-0123-456789abcdef';
      const original = structuredClone(press.action);
      transport.post(press);
      const heartbeat = channel.sent.findLast(({ msg }) => msg?.probe !== undefined).msg;
      incoming('former', heartbeat);
      incoming('former', { t: 'sign', req: press.req, event: 'unsigned' });
      if (stage === 'signature sent') transport.post({ t: 'signed', req: press.req, event: 'signed' });
      if (stage === 'signing cancelled') incoming('former', { t: 'sign.cancel', req: press.req });
      press.action.what.draft.text = 'later edit';

      deliver(channel, { leader: true, epoch: 'replacement' });
      welcome(channel, 'replacement');
      const sentOn = (epoch) => channel.sent.filter((m) => m.epoch === epoch && m.msg?.t === 'act');
      assert.equal(sentOn('replacement').length, 0, 'wait for the replacement to be ready');
      incoming('former', { t: 'result', req: press.req, ok: false });
      incoming('replacement', ready);
      const replay = stage !== 'signing cancelled';
      if (stage === 'signature sent') original.what.handoff = { unsigned: 'unsigned', signed: 'signed' };
      assert.deepEqual(sentOn('replacement').map(({ msg: { req, action } }) => ({ req, action })),
        replay ? [{ req: press.req, action: original }] : []);
      assert.deepEqual(received.filter(({ t }) => t === 'result').map(({ error }) => error?.code),
        replay ? [] : ['offline']);
      if (!replay) return;

      if (stage === 'awaiting signature') incoming('replacement', { t: 'sign', req: press.req, event: 'unsigned' });
      deliver(channel, { leader: true, epoch: 'third' });
      welcome(channel, 'third');
      incoming('third', ready);
      assert.deepEqual(sentOn('third').map(m => m.msg.action), [original]);
      incoming('third', { t: 'publish.signed', req: press.req, id: 'canonical' });
      deliver(channel, { leader: true, epoch: 'fourth' });
      welcome(channel, 'fourth');
      incoming('fourth', ready);
      assert.equal(sentOn('fourth').length, 0);
    }, true));
}

test('a genuine timer pause gives a responsive port time to answer', () =>
  fixture((transport, port, state) => {
    deliver(port, ready);
    state.advance(501);
    transport.post(act('draft'));
    state.advance(2000);
    assert.equal(state.ports.length, 1);
    deliver(port, probe(port));
    state.advance(500);
    assert.equal(state.ports.length, 1);
    assert.deepEqual(actions(port).map(({ req }) => req), ['draft']);
  }));

test('a cancelled staged action cannot be dispatched after recovery', () =>
  fixture((transport, port, state) => {
    deliver(port, ready);
    const received = [];
    transport.listen((msg) => received.push(msg));
    state.advance(501);
    transport.post({ t: 'action.window', op: 'stage', req: 'edit', action: { a: 'follow' } });
    transport.post({ t: 'action.window', op: 'cancel', req: 'edit' });
    assert.equal(received.at(-1).error.code, 'cancelled');
    state.silence();
    const current = state.ports[1];
    deliver(current, ready);
    assert.equal(current.sent.some((msg) => msg.req === 'edit'), false);
  }));
