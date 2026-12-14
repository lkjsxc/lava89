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
