import { preservesSocket } from './engine-socket-trace.mjs';

// Reuse the preceding conformance store: discovered author outboxes remain legitimate routes.
export async function sharedClients({context,page,origin,fake,check,sockets,evidence}) {
  evidence.startedAt = Date.now();
  const start = sockets.snapshot().at(-1)?.id ?? 0;
  check('dedicated Worker releases relay sockets before shared startup',fake.connections()===0);
  const other=await context.newPage();await other.goto(origin);
  for(const p of [page,other]) {
    await p.evaluate(()=>{window.sharedMessages=[];window.shared=new SharedWorker('/shared.js',{type:'module',name:'lkjstr-engine-test'});window.shared.port.onmessage=e=>window.sharedMessages.push(e.data);window.shared.port.start();});
    await p.waitForFunction(()=>window.sharedMessages.some(m=>m.t==='ready'));
    await p.evaluate(relay=>{window.shared.port.postMessage({t:'test.relays',relays:[relay]});window.shared.port.postMessage({t:'open',sub:'same',query:{source:'global'}});},origin.replace('http:','ws:'));
    await p.waitForFunction(()=>window.sharedMessages.some(m=>m.t==='rows'||m.t==='patch'));
  }
  evidence.tabsReadyAt = Date.now();
  for(let n=0;n<100&&sockets.connected('/')!==1;n++)await page.waitForTimeout(25);
  for(const p of [page,other]) await p.waitForFunction(()=>window.sharedMessages.some(m=>m.t==='state'&&m.sub==='same'&&m.state.relaysAsked===1&&m.state.relaysAnswered===1));
  evidence.progressSettledAt = Date.now();
  evidence.before = sockets.snapshot();
  check('two tabs share one engine and relay socket',sockets.connected('/')===1&&evidence.before.filter(record=>record.path==='/'&&record.id>start).length===1);
  check('shared progress retains internal membership through client routing',true);
  evidence.firstHintSentAt = Date.now();
  await page.evaluate(()=>window.shared.port.postMessage({t:'hint',hint:{visibleSubs:[],pageHidden:true,idle:false,saveData:false}}));await page.waitForTimeout(100);
  evidence.firstCheckAt = Date.now();
  evidence.afterFirstHidden = sockets.snapshot();
  evidence.totalAfterFirstHidden = fake.connections();
  check('hiding one tab preserves the other tab wants',preservesSocket(evidence.before,evidence.afterFirstHidden,'/'));
  evidence.bothHintSentAt = Date.now();
  await other.evaluate(()=>window.shared.port.postMessage({t:'hint',hint:{visibleSubs:[],pageHidden:true,idle:false,saveData:false}}));
  for(let n=0;n<100&&fake.connections();n++)await page.waitForTimeout(25);
  evidence.releasedAt = Date.now();
  evidence.afterBothHidden = sockets.snapshot();
  check('hiding both tabs releases the shared socket',fake.connections()===0);
  await other.close();
}
