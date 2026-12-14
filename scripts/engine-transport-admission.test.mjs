import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliver, fixture, hello } from './engine-transport-fixture.mjs';
const ready={t:'ready'};
const key='01234567-89ab-cdef-0123-456789abcdef';
const req='draft', account='writer';
const press={t:'act',req,action:{as:account,a:'publish',what:{k:'note',draft:{text:'original'},noteKey:key}}};
const admitted=id=>({t:'note.outbox',keys:[],statuses:[],admission:{req,account,key,id,token:7}});
const status={t:'note.outbox',keys:[key],statuses:[{account,key,id:'canonical',phase:'sent',committed:true,delivery:[{state:'ok'}]}]};
const actions=port=>port.sent.filter(m=>m.t==='act');

test('admission is still uncertain if the original Worker stops before a sign or a local checkpoint response',()=>
  fixture((transport,first,state)=>{
    const seen=[];
    transport.listen(m=>seen.push(m));
    deliver(first,ready);
    transport.post(press);
    assert.equal(actions(first).length,1);
    deliver(first,{t:'reconnect'});
    const second=state.ports.at(-1);
    deliver(first,{t:'sign',req,event:'late'});
    deliver(second,ready);
    assert.equal(actions(second)[0]?.action.what.noteKey,key);
    deliver(second,admitted(null));
    deliver(second,{t:'reconnect'});
    const third=state.ports.at(-1);
    deliver(third,ready);
    assert.equal(actions(third)[0]?.action.what.noteKey,key);
    assert.equal(seen.some(m=>m.t==='sign'||m.t==='result'),false);
    deliver(third,admitted('canonical'));
    deliver(third,status);
    deliver(third,status);
    assert.deepEqual(seen.filter(m=>m.t==='publish.signed').map(m=>m.id),['canonical']);
    assert.deepEqual(seen.filter(m=>m.t==='result').map(m=>m.ok),[true]);
  }));

test('a follower press in a retired broker epoch gets one authoritative outcome and no generic replay',()=>
  fixture((transport,_first,state)=>{
    const seen=[];
    transport.listen(m=>seen.push(m));
    const channel=state.channels[0];
    const greet=epoch=>{
      const {from:to,join}=hello(channel);
      deliver(channel,{to,join,epoch,welcome:true,ready});
      return to;
    };
    const to=greet('retiring');
    // The leader has suspended. Its queued messages are never received.
    transport.post(press);
    transport.post({t:'act',req:'follow',action:{a:'follow'}});
    assert.equal(channel.sent.filter(m=>m.msg?.t==='act').length,2);
    deliver(channel,{leader:true,epoch:'successor'});
    greet('replacement');
    const successor=channel.sent.filter(m=>m.epoch==='replacement'&&m.msg?.t==='act');
    assert.deepEqual(successor.map(m=>m.msg.req),[req]);
    deliver(channel,{to,epoch:'retiring',msg:{t:'sign',req,event:'retired'}});
    for(const msg of [admitted('canonical'),status,status])deliver(channel,{to,epoch:'replacement',msg});
    assert.deepEqual(seen.filter(m=>m.t==='result').map(m=>[m.req,m.ok]),[['follow',false],[req,true]]);
    assert.ok(!seen.some(m=>m.t==='sign'));
  },true));

test('a keyed press survives a twenty-second authoritative startup but still has a deadline',()=>
  fixture((transport,port,state)=>{
    const seen=[];
    transport.listen(m=>seen.push(m));
    transport.post(press);
    state.advance(20_000);
    deliver(port,ready);
    assert.equal(actions(port).length,1);
    state.advance(41_000);
    assert.deepEqual(seen.filter(m=>m.t==='result').map(m=>m.ok),[false]);
  }));

test('a reattach answered while waiting for the election lock keeps its live Worker',()=>
  fixture((_transport,first,state,set)=>{
    let election;
    set('localStorage',{getItem:()=>'',setItem:()=>{}});
    navigator.locks.request=(_name,_options,run)=>{election=run;return Promise.resolve();};
    deliver(first,ready);
    deliver(first,{t:'reconnect'});
    state.advance(5_001);
    deliver(state.ports[1],ready);
    election();
    assert.equal(state.workers.length,2);
  }));

for (const cause of ['expired', 'discarded']) {
  test('late ready and a delayed draft lock cannot authorize a ' + cause + ' local signature', () =>
    fixture((transport,port,state)=>{
      const seen=[];
      transport.listen(m=>seen.push(m));
      transport.post(press);
      state.advance(55_000);
      deliver(port,ready);
      assert.equal(actions(port).length,1);
      if(cause==='discarded') transport.post({t:'note.discard',account,key});
      state.advance(7_000);
      // The live host can answer heartbeats while it waits for another writer.
      deliver(port,{t:'heartbeat'});
      deliver(port,admitted(null));
      assert.equal(port.sent.filter(m=>m.t==='note.authorize').length,0);
      assert.deepEqual(port.sent.filter(m=>m.t==='note.cancel').map(m=>m.req),[req]);
      assert.deepEqual(seen.filter(m=>m.t==='result').map(m=>m.ok),[false]);
    }));
}

test('only a live pending intent can grant the Worker a single signing slot',()=>
  fixture((transport,port)=>{
    deliver(port,ready);
    transport.post(press);
    transport.post({t:'note.discard',account:'other',key});
    deliver(port,admitted(null));
    deliver(port,admitted(null));
    const grants=port.sent.filter(m=>m.t==='note.authorize');
    assert.equal(grants.length,1);
    assert.equal(grants[0].token,7);
    assert.equal(grants[0].req,req);
    assert.ok(grants[0].deadline>Date.now());
  }));

// A new port can share the very Worker that is still saving the signed body.
// Two independent IDB transactions take 14s + 13s. The second port arrives
// after 9s and exhausts its 15s lock wait before the first checkpoint.
for (const discarded of [false, true]) {
  test('busy reattach after a grant keeps the original checkpoint' + (discarded ? ' through discard' : ''), () =>
    fixture((transport, first, state) => {
      const seen = [];
      transport.listen(m => seen.push(m));
      deliver(first, ready);
      transport.post(press);
      deliver(first, admitted(null));
      state.advance(9_000);
      deliver(first, { t: 'reconnect' });
      const second = state.ports.at(-1);
      deliver(second, ready);
      assert.equal(actions(second).length, 1);
      state.advance(15_000);
      deliver(second, { t: 'result', req, ok: false, error: { code: 'internal' } });
      if (discarded) transport.post({ t: 'note.discard', account, key });
      deliver(second, { t: 'note.outbox', account, keys: [key], statuses: [] });
      assert.equal(seen.some(m => m.t === 'result'), false);
      assert.equal(seen.some(m => m.t === 'note.outbox' && m.keys.includes(key)), false);
      state.advance(3_000);
      assert.equal(actions(second).length, 2);
      for (const action of actions(second)) {
        assert.equal(action.action.as, account);
        assert.deepEqual(action.action.what, press.action.what);
      }
      deliver(second, admitted('canonical'));
      deliver(second, status);
      deliver(second, status);
      assert.equal([first, second].flatMap(p => p.sent).filter(m => m.t === 'note.authorize').length, 1);
      assert.deepEqual(seen.filter(m => m.t === 'publish.signed').map(m => m.id), ['canonical']);
      assert.deepEqual(seen.filter(m => m.t === 'result').map(m => [m.ok, m.id]), [[true, 'canonical']]);
      if (discarded) assert.ok(second.sent.some(m => m.t === 'note.discard' && m.account === account && m.key === key));
    }));
}

test('a disconnected grant stays unresolved past a fresh admission deadline', () =>
  fixture((transport, first, state) => {
    const seen = [];
    transport.listen(m => seen.push(m));
    deliver(first, ready);
    transport.post(press);
    deliver(first, admitted(null));
    deliver(first, { t: 'reconnect' });
    state.advance(61_000);
    assert.equal(seen.some(m => m.t === 'result'), false);
    const second = state.ports.at(-1);
    deliver(second, ready);
    state.advance(3_000);
    assert.equal(actions(second).length, 1);
    deliver(second, admitted('canonical'));
    deliver(second, status);
    assert.deepEqual(seen.filter(m => m.t === 'result').map(m => m.id), ['canonical']);
  }));

test('discard during granted reattach waits for locked absence and never grants again', () =>
  fixture((transport, first, state) => {
    const seen = [];
    transport.listen(m => seen.push(m));
    deliver(first, ready);
    transport.post(press);
    deliver(first, admitted(null));
    deliver(first, { t: 'reconnect' });
    const second = state.ports.at(-1);
    deliver(second, ready);
    transport.post({ t: 'note.discard', account, key });
    state.advance(3_000);
    assert.equal(seen.some(m => m.t === 'result'), false);
    assert.equal(actions(second).length, 2);
    deliver(second, admitted(null));
    assert.equal(second.sent.some(m => m.t === 'note.authorize'), false);
    assert.deepEqual(seen.filter(m => m.t === 'result').map(m => m.cancelled), [true]);
  }));

for (const elapsed of [59_999, 60_000]) {
  test('a replacement slot keeps the first grant deadline at ' + elapsed + 'ms', () =>
    fixture((transport, first, state, set) => {
      const seen = [];
      set('Date', class extends Date { static now() { return 100_000 + state.now; } });
      transport.listen(m => seen.push(m));
      deliver(first, ready);
      transport.post(press);
      deliver(first, admitted(null));
      const [grant] = first.sent.filter(m => m.t === 'note.authorize');
      state.advance(9_000);
      deliver(first, { t: 'reconnect' });
      const second = state.ports.at(-1);
      deliver(second, ready);
      state.advance(elapsed - 9_000);
      // A replacement prepared slot proves the old Worker committed nothing.
      deliver(second, admitted(null));
      const grants = second.sent.filter(m => m.t === 'note.authorize');
      assert.deepEqual(grants.map(m => m.deadline), elapsed < 60_000 ? [grant.deadline] : []);
      assert.deepEqual(seen.filter(m => m.t === 'result').map(m => m.ok), elapsed < 60_000 ? [] : [false]);
    }));
}
