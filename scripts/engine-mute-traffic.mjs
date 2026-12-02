// Loopback-only list conformance; compiled helpers and Worker bytes are supplied by the gate.
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {loadavg} from 'node:os';
import {resolve,join} from 'node:path';
import {chromium} from 'playwright-core';
import bundle from 'playwright-core/lib/utilsBundle';
import {fakeRelay} from './browser-relay.mjs';
import {listFixture} from './engine-private-list-fixture.mjs';
import {listClient} from './engine-private-list-client.mjs';
import assert from 'node:assert/strict';
const pkg=resolve(process.env.LAVA89_ENGINE_PKG??'tmp/engine-pkg');
const output=resolve(process.env.LAVA89_ENGINE_REPORT??'tmp/mute-traffic-loopback');
await mkdir(output,{recursive:true});
process.env.TMPDIR=process.env.LAVA89_TEST_TMPDIR??join(resolve(process.env.CARGO_TARGET_DIR??'target','..'),'tmp');
await mkdir(process.env.TMPDIR,{recursive:true});
const report={at:new Date().toISOString(),load:loadavg(),package:pkg,checks:[],
  wasmSha256:createHash('sha256').update(await readFile(join(pkg,'lava89_engine_bg.wasm'))).digest('hex')};
const check=(name,ok)=>{report.checks.push({name,ok:!!ok});console.log((ok?'ok ':'FAIL ')+name);};
const boot=`const NativeWebSocket=self.WebSocket;
self.WebSocket=class extends NativeWebSocket{constructor(url,...args){
if(new URL(url).origin!==self.location.origin.replace('http:','ws:'))throw Error('owned fixture blocked socket');
super(url,...args);}};
import init,{start} from './lava89_engine.js';
const queued=[];self.onmessage=e=>queued.push(e);await init();self.engineHandle=start();
const input=self.onmessage;for(const e of queued)input(e);`;
const fake=fakeRelay();
const observed={bytesIn:0,bytesOut:0,eventsReceived:0,eventsSent:0};
function record(raw,sent){const bytes=Buffer.byteLength(raw);const event=JSON.parse(String(raw))[0]==='EVENT';observed[sent?'bytesOut':'bytesIn']+=bytes;observed[sent?'eventsSent':'eventsReceived']+=Number(event);}
let server,sockets,browser,fixture;
try{
  fixture=await listFixture();
  server=createServer(async(req,res)=>{
    const path=new URL(req.url,'http://fixture').pathname;
    if(path==='/')return res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><title>Mute and traffic fixture</title>');
    if(path==='/worker.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(boot);
    if(!['/lava89_engine.js','/lava89_engine_bg.wasm'].includes(path))return res.writeHead(404).end();
    try{res.writeHead(200,{'content-type':path.endsWith('.wasm')?'application/wasm':'text/javascript'})
      .end(await readFile(join(pkg,path)));}catch{res.writeHead(404).end();}
  });
  await new Promise((ok,bad)=>{server.once('error',bad);server.listen(0,'127.0.0.1',ok);});
  const origin='http://127.0.0.1:'+server.address().port;
  sockets=new bundle.wsServer({server});
  sockets.on('connection',(socket,req)=>{
    if(req.url==='/bunker')return fixture.relay(socket);
    fake.route({send:raw=>{if(socket.readyState===1){record(raw,false);socket.send(raw);}},
      onMessage:fn=>socket.on('message',raw=>{record(raw,true);fn(raw);}),onClose:fn=>socket.on('close',fn)});
  });
  const base=process.env.HOME+'/.cache/ms-playwright';
  const binary=process.env.LAVA89_CHROME??join(base,(await readdir(base)).filter(n=>n.startsWith('chromium-')).sort().pop(),'chrome-linux64/chrome');
  browser=await chromium.launch({executablePath:binary,args:['--no-sandbox']});
  for(const event of fixture.first.events)fake.add(event);
  const client=await listClient({browser,origin,fixture,fake,kind:'local'});
  try{
    await client.open('mutes');
    const rows=await client.until(ms=>client.rows(ms,'mutes').some(r=>r.visibility==='private'));
    const list=client.rows(rows,'mutes');
    const publicRow=list.find(r=>r.target?.word==='public-list-fixture');
    assert.equal(publicRow?.visibility,'public');
    assert.equal(fake.published.length,0);
    check('migration does not publish',true);
    const result=await client.act({a:'mute.edit',as:client.pubkey,edits:[
      {target:publicRow.target,on:true,visibility:'private'},
      {target:{k:'word',word:'batch-fixture'},on:true,visibility:'public'},
    ]});
    assert.equal(result.ok,true,JSON.stringify(result.error));
    const events=fake.published.filter(e=>e.kind===10000);
    assert.equal(events.length,1);
    assert.deepEqual(events[0].tags,[['word','batch-fixture']]);
    const plain=JSON.parse((await fixture.call({crypto:{operation:'nip44.decrypt',peer:client.pubkey,data:events[0].content}})).value);
    assert(plain.some(t=>t[0]==='word'&&t[1]==='private-list-fixture'));
    assert(plain.some(t=>t[0]==='word'&&t[1]==='public-list-fixture'));
    assert(plain.some(t=>t[0]==='p'));
    check('batch produces exactly one correct signed kind 10000',true);
    await client.until(ms=>client.rows(ms,'mutes').some(r=>r.target?.word==='public-list-fixture'&&r.visibility==='private'));
    let serial=0;
    async function stats(){
      const req='traffic-'+(++serial);
      await client.send({t:'stats',req});
      return (await client.until(ms=>ms.some(m=>m.t==='stats'&&m.req===req))).find(m=>m.t==='stats'&&m.req===req).stats.traffic;
    }
    let snapshot,matched=false;
    for(let i=0;i<8;i++){
      await client.page.waitForTimeout(500);
      const before={...observed};
      snapshot=await stats();
      const after={...observed};
      if(JSON.stringify(before)!==JSON.stringify(after))continue;
      matched=['bytesIn','bytesOut'].every(k=>Math.abs(snapshot.total[k]-after[k])<=after[k]*0.01)
        && ['eventsReceived','eventsSent'].every(k=>snapshot.total[k]===after[k])
        && snapshot.relays.some(r=>r.url===client.relay&&['bytesIn','bytesOut'].every(k=>Math.abs(r[k]-after[k])<=after[k]*0.01));
      if(matched)break;
    }
    report.observed={...observed};report.traffic=snapshot;
    check('actual loopback payload bytes within one percent and event counts exact',matched);
    assert(snapshot.total.bytesIn>0&&snapshot.total.bytesOut>0);
    await client.page.waitForTimeout(6000);
    snapshot=await stats();
    async function restart(){
      await client.page.evaluate(()=>{
        window.worker.terminate();window.messages=[];window.worker=new Worker('/worker.js',{type:'module'});
        window.worker.onmessage=e=>window.messages.push(e.data);
        window.worker.onerror=e=>window.messages.push({t:'worker-error',error:e.message});
      });
      await client.until(ms=>ms.some(m=>m.t==='ready'));
    }
    await restart();
    const restored=await stats();
    check('cumulative payload counters survive worker reload',restored.startedAt===snapshot.startedAt&&
      ['bytesIn','bytesOut','eventsReceived','eventsSent'].every(k=>restored.total[k]===snapshot.total[k]));
    assert.equal((await client.act({a:'traffic.reset'})).ok,true);
    const reset=await stats();
    assert(reset.startedAt>restored.startedAt);
    assert(Object.values(reset.total).every(v=>v===0));
    await restart();
    const resetRestored=await stats();
    check('reset persists across worker reload',resetRestored.startedAt===reset.startedAt&&Object.values(resetRestored.total).every(v=>v===0));
  }finally{await client.close();}

}catch(error){report.failure=String(error);console.error(report.failure);process.exitCode=1;}
finally{
  await browser?.close();await fixture?.close();
  if(sockets){for(const s of sockets.clients)s.terminate();await new Promise(ok=>sockets.close(ok));}
  if(server?.listening)await new Promise(ok=>server.close(ok));
  report.finishedAt=new Date().toISOString();report.loadEnd=loadavg();
  report.seconds=(Date.parse(report.finishedAt)-Date.parse(report.at))/1000;
  report.ok=!report.failure&&report.checks.every(c=>c.ok);
  await writeFile(join(output,'report.json'),JSON.stringify(report,null,2)+'\n');
  if(!report.ok)process.exitCode=1;
  console.log('Mute and traffic evidence: '+join(output,'report.json'));
}
