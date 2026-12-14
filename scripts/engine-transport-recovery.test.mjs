import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workerTransport } from '../engine/transport.js';
import { deliver, fixture } from './engine-transport-fixture.mjs';
const ready = {t: 'ready'};
const note = { t: 'act', req: 'draft', action: { a: 'publish', as: 'writer', what: { k: 'note', draft: { text: 'one' } } } };
const acts = port => port.sent.filter(m => m.t === 'act');

test('a lost action probe is retried, then unrelated traffic cannot hold a press forever', () =>
  fixture((transport, port, state) => {
    const received = [];
    transport.listen(msg => received.push(msg));
    deliver(port, ready);
    state.advance(600);
    transport.post({ t: 'act', req: 'follow', action: { a: 'follow' } });
    for (let i = 0; i < 32; i++) {
      deliver(port, { t: 'heartbeat' });
      state.advance(500);
    }
    const probes = port.sent.filter(m => m.probe);
    assert.ok(probes.length > 1 && probes.length <= 4);
    assert.equal(received.find(m => m.req === 'follow')?.ok, false);
    deliver(port, probes.at(-1));
    assert.deepEqual(acts(port), []);
  }));

test('a freeze between ready and a press preserves only an undispatched note', () =>
  fixture((transport, _port, state) => {
    state.lead();
    const old = state.pairs[0].port1;
    deliver(old, ready);
    state.document('freeze');
    transport.post(note);
    state.document('resume');
    state.lead();
    const current = state.pairs.at(-1).port1;
    deliver(current, ready);
    assert.deepEqual(acts(old), []);
    assert.deepEqual(acts(current).map(m => m.req), ['draft']);
  }, true));

test('a broker welcomes only an admitted peer and retires a replaced port', () =>
  fixture((_transport, _port, state) => {
    state.lead();
    const channel = state.channels[0];
    const hello = join => ({ hello: true, from: 'peer', join });
    const welcomes = () => channel.sent.filter(m => m.welcome);
    deliver(channel, hello('one'));
    const first = state.pairs.at(-1).port1;
    assert.deepEqual(welcomes(), []);
    deliver(first, {t:'heartbeat'});
    assert.deepEqual(welcomes(), []);
    deliver(first, {t:'reconnect'});
    assert.ok(first.closed);
    assert.ok(channel.sent.some(m => m.rejected && m.join === 'one'));
    deliver(channel, hello('two'));
    const second = state.pairs.at(-1).port1;
    const snapshot = {t:'action.window', phase:'snapshot', hold:true};
    deliver(second, snapshot);
    deliver(second, ready);
    assert.equal(welcomes().length, 1);
    assert.deepEqual(channel.sent.at(-1).msg,snapshot);
    deliver(channel, { ...hello('three'), replace: welcomes()[0].epoch });
    assert.equal(second.sent.at(-1)?.t, 'detach');
    assert.ok(second.closed);
    deliver(second, ready);
    assert.equal(welcomes().length, 1);
    deliver(state.pairs.at(-1).port1, ready);
    assert.equal(welcomes().at(-1).join, 'three');
  }, true));

test('silent reattach selects one successor and fences callbacks from the old name', () =>
  fixture((transport, first, state, set) => {
    const values = new Map();
    set('localStorage', { getItem: k => values.get(k), setItem: (k,v) => values.set(k,v) });
    navigator.locks.request = (_name, _opts, run) => Promise.resolve(run({}));
    const seen = [];
    transport.listen(m => seen.push(m));
    deliver(first, ready);
    transport.post({t:'open',sub:'saved',query:{source:'global'}});
    state.silence();
    assert.equal(state.workers[1].name, state.workers[0].name);
    state.advance(6_000);
    assert.notEqual(state.workers[2].name, state.workers[0].name);
    deliver(state.ports[2],ready);
    deliver(first,{t:'result',req:'retired'});
    deliver(state.ports[1],{t:'result',req:'retired'});
    assert.equal(state.ports[2].sent.filter(m => m.sub === 'saved').length, 1);
    assert.equal(seen.some(m => m.req === 'retired'), false);
  }));

test('a repeated admission refusal fences old callbacks while waiting for capacity', () =>
  fixture((transport, first, state) => {
    deliver(first, ready);
    deliver(first, {t:'reconnect'});
    const second = state.ports.at(-1);
    deliver(second, {t:'reconnect'});
    deliver(second, ready);
    transport.post(note);
    assert.ok(second.closed);
    assert.equal(state.ports.length, 2);
    state.advance(1_500);
    assert.equal(state.ports.length, 3);
    deliver(state.ports[2],ready);
    assert.equal(acts(second).length, 0);
    assert.equal(acts(state.ports[2]).length, 1);
  }));

test('a checkpointed note gets a terminal result even without replacement ready', () =>
  fixture((transport, first, state) => {
    const seen = [], press = structuredClone(note);
    press.action.what.noteKey = '01234567-89ab-cdef-0123-456789abcdef';
    transport.listen(m => seen.push(m));
    transport.post(press);
    deliver(first, ready);
    deliver(first, {t:'publish.signed', req:press.req, id:'one'});
    deliver(first, {t:'reconnect'});
    state.advance(61_000);
    const results = seen.filter(m => m.t === 'result');
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, false);
    deliver(state.ports.at(-1), ready);
    assert.equal(acts(state.ports.at(-1)).length, 0);
  }));

test('a saved checkpoint after lost acknowledgement is followed to positive evidence exactly once', () =>
  fixture((transport, first, state) => {
    const seen = [], press = structuredClone(note);
    const key = press.action.what.noteKey = '01234567-89ab-cdef-0123-456789abcdef';
    transport.listen(m => seen.push(m));
    transport.post(press);
    deliver(first, ready);
    deliver(first, {t:'sign', req:press.req, event:'u'});
    transport.post({t:'signed', req:press.req, event:'s'});
    deliver(first, {t:'reconnect'});
    const replacement = state.ports.at(-1);
    deliver(replacement, ready);
    assert.deepEqual(acts(replacement)[0].action.what.handoff, {unsigned:'u', signed:'s'});
    const other = {key, account:'different', id:'wrong', phase:'sent', delivery:[{state:'ok'}]};
    deliver(replacement,{t:'note.outbox',admission:{account:'different',key,req:press.req,id:'wrong'}});
    deliver(replacement, {t:'note.outbox', statuses:[other]});
    assert.equal(seen.some(m => m.t === 'publish.signed' || m.t === 'result'), false);
    deliver(replacement,{t:'note.outbox',admission:{account:'writer',key,req:press.req,id:'canonical'}});
    deliver(replacement,{t:'note.outbox',statuses:[{...other,account:'writer'}]});
    const status = {key, account:'writer', id:'canonical', phase:'sending', delivery:[]};
    deliver(replacement, {t:'note.outbox', statuses:[status]});
    assert.equal(seen.filter(m => m.t === 'result').length, 0);
    deliver(replacement, {t:'publish.signed', req:press.req, id:'canonical'});
    assert.equal(seen.filter(m => m.t === 'publish.signed').length, 1);
    status.phase = 'sent';
    status.delivery.push({state:'ok'});
    deliver(replacement, {t:'note.outbox', statuses:[{...status,committed:false}]});
    assert.equal(seen.filter(m => m.t === 'result').length, 0);
    deliver(replacement, {t:'note.outbox', statuses:[status]});
    deliver(replacement, {t:'note.outbox', statuses:[status]});
    assert.deepEqual(seen.filter(m => m.t === 'result').map(m => m.ok), [true]);
  }));

test('two silent documents elect one shared successor and replay on their own ports', () =>
  fixture((transport, first, state, set) => {
    let name = '', writes = 0;
    set('localStorage', { getItem: () => name, setItem: (_,v) => { writes++; name = v; } });
    navigator.locks.request = (_name, _opts, run) => Promise.resolve(run({}));
    const other = workerTransport();
    try {
      deliver(first, ready);
      deliver(state.ports[1], ready);
      transport.post({ t:'open', sub:'one', query:{ source:'global' } });
      other.post({ t:'open', sub:'two', query:{ source:'global' } });
      state.silence();
      assert.equal(state.ports.length, 4);
      state.advance(5_001);
      assert.equal(writes, 1);
      assert.equal(state.ports.length, 6);
      assert.equal(state.workers[4].name, state.workers[5].name);
      assert.notEqual(state.workers[4].name, state.workers[0].name);
      for (const [i, sub] of [[4,'one'],[5,'two']]) {
        deliver(state.ports[i], ready);
        assert.deepEqual(state.ports[i].sent.filter(m => m.t === 'open').map(m => m.sub), [sub]);
      }
    } finally { other.close(); }
  }));

test('a full broker rejects without a welcome until a retired peer frees its port', () =>
  fixture((_transport, _first, state) => {
    state.lead();
    const channel = state.channels[0];
    const hello = id => ({hello:true, from:id, join:id});
    for (let i=0;i<31;i++) {
      deliver(channel, hello(String(i)));
      deliver(state.pairs.at(-1).port1, ready);
    }
    deliver(channel, hello('waiting'));
    assert.equal(state.pairs.length,32);
    assert.deepEqual(channel.sent.at(-1),{to:'waiting',join:'waiting',rejected:true});
    const {epoch} = channel.sent.find(m => m.to==='0' && m.welcome);
    deliver(channel, {from:'0', epoch, msg:{t:'detach'}});
    assert.ok(state.pairs[1].port1.closed);
    deliver(channel, hello('waiting'));
    assert.ok(channel.sent.at(-1).rejected);
    deliver(state.pairs.at(-1).port1, ready);
    assert.equal(channel.sent.filter(m => m.welcome && m.to==='waiting').length,1);
  }, true));
