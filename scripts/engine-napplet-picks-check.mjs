// Production Worker and signed disposable fixtures; never connect to public relays.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { actsBoot } from './engine-acts-boot.mjs';
import { matchesActFilter } from './engine-acts-relay.mjs';

const now = Math.floor(Date.now() / 1000);
const pk = seed => Buffer.from(schnorr.getPublicKey(Buffer.alloc(32,seed))).toString('hex');
function event(seed, kind, tags, content, age = 10) {
  const pubkey = pk(seed), created_at = now - age;
  const id = createHash('sha256').update(JSON.stringify([0,pubkey,created_at,kind,tags,content])).digest('hex');
  return { id, pubkey, created_at, kind, tags, content, sig: Buffer.from(schnorr.sign(Buffer.from(id,'hex'),Buffer.alloc(32,seed))).toString('hex') };
}
const manifest = (seed,kind,d,title,age) => event(seed,kind,[
  ...(kind===35129 ? [['d',d]] : []),['x','a'.repeat(64)],['title',title],['t','tools'],
],title,age);
const old = manifest(6,35129,'one:tool','Old',90);
const latest = manifest(6,35129,'one:tool','Latest',40);
const other = manifest(7,35129,'two','Other',40);
const fallback = manifest(4,35129,'fallback','Followed author',40);
const root = manifest(8,15129,'','Root',40);
const snapshot = manifest(9,5129,'','Snapshot',40);
const addr = e => [e.kind,e.pubkey,e.tags.find(t=>t[0]==='d')?.[1]??''].join(':');
const missing = '35129:'+pk(10)+':missing';
const reaction = (seed,e,age) => event(seed,7,[['e',e.id],['k',String(e.kind)]],'+',age);
const catalog = [
  event(1,3,[['p',pk(2)],['p',pk(3)],['p',pk(4)]],''),
  event(12,3,[['p',pk(7)]],''),
  old,latest,other,fallback,root,snapshot,
  reaction(2,old,29), reaction(2,latest,28),
  event(3,7,[['a',addr(latest)]],'+',25),
  event(4,16,[['e',latest.id],['k','35129']],'',24),
  reaction(2,other,20), reaction(2,other,19),
  reaction(3,root,18), reaction(4,snapshot,17),
  event(2,7,[['a',missing]],'+',16), reaction(11,latest,15),
];
const assets = new Map([
  ['/lava89_engine.js',await readFile('tmp/engine-pkg/lava89_engine.js')],
  ['/lava89_engine_bg.wasm',await readFile('tmp/engine-pkg/lava89_engine_bg.wasm')],
  ['/worker.js',actsBoot('/lava89_engine.js').replace("u.pathname!=='/relay'","!['/relay','/relay2'].includes(u.pathname)")],
]);
const requests = [];
let forbidden = 0;
const server = createServer((req,res)=>{
  if(req.url==='/') return res.end('<!doctype html><title>Napplet picks fixture</title>');
  if(['/relay','/relay2'].includes(req.url)) {
    res.setHeader('Content-Type','application/nostr+json');
    return res.end(JSON.stringify({limitation:{max_limit:200}}));
  }
  const asset=assets.get(req.url);
  if(!asset) { res.statusCode=404; return res.end(); }
  res.setHeader('Content-Type',req.url.endsWith('.wasm')?'application/wasm':'text/javascript');
  res.end(asset);
});
const wss=new WebSocketServer({server});
wss.on('connection',(socket,req)=>{
  if(!['/relay','/relay2'].includes(req.url)) { forbidden++; return socket.close(); }
  socket.on('message',raw=>{
    const [kind,id,...filters]=JSON.parse(String(raw));
    if(kind==='CLOSE') {
      for(const r of requests) if(r.id===id&&r.socket===socket) r.closed=true;
      return;
    }
    if(kind!=='REQ'||requests.length>=100) { forbidden++; return socket.close(); }
    requests.push({socket,id,filters,closed:false,path:req.url});
    for(const f of filters) for(const e of catalog.filter(e=>matchesActFilter(e,f)).sort((a,b)=>b.created_at-a.created_at).slice(0,f.limit??200)) {
      const payload=JSON.stringify(['EVENT',id,e]);
      socket.send(payload); socket.send(payload); // duplicate delivery, not a second vote
    }
    socket.send(JSON.stringify(['EOSE',id]));
  });
});
let browser;
try {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.LAVA89_CHROME?{executablePath:process.env.LAVA89_CHROME}:{})});
  const page=await browser.newPage();
  await page.goto(origin);
  await page.evaluate(()=>{
    window.inbox=[];
    window.worker=new Worker('/worker.js',{type:'module'});
    window.worker.onmessage=e=>{if(window.inbox.length<1000) window.inbox.push(e.data);};
  });
  const send=data=>page.evaluate(data=>window.worker.postMessage(data),data);
  const result=async req=>{
    await page.waitForFunction(req=>window.inbox.some(m=>m.t==='activity'&&m.req===req&&!m.pending),req,{timeout:30000});
    return page.evaluate(req=>window.inbox.filter(m=>m.t==='activity'&&m.req===req),req);
  };
  const picks=async (req,account)=>{
    await send({t:'activity',req,query:{kind:'napplet-picks',account,fetch:true,limit:64}});
    return result(req);
  };
  await page.waitForFunction(()=>window.inbox.some(m=>m.t==='ready'),null,{timeout:15000});
  await send({t:'configure',config:{language:'en',heuristics:false,prefetch:false}});
  await send({t:'relays',relays:['/relay','/relay2'].map(p=>({url:origin.replace('http:','ws:')+p,read:true,write:false,search:false}))});
  const first=await picks('primary',pk(1));
  assert.equal(first[0].pending,true);
  assert(first.some(m=>m.pending&&m.rows.some(r=>r.resolution==='loading')));
  const final=first.at(-1);
  assert(!final.failed,'primary finite reads should complete');
  const rows=final.rows;
  assert.equal(rows.length,6,JSON.stringify(rows.map(r=>[r.key,r.resolution,r.reactorCount,r.manifest?.title])));
  assert.equal(rows[0].key,addr(latest));
  assert.equal(rows[0].manifest.id,latest.id);
  assert.deepEqual(rows[0].manifest.tags,['tools']);
  assert.equal(rows[0].reactorCount,3);
  assert.deepEqual(rows[0].reactors.map(a=>a.pubkey),[pk(4),pk(3),pk(2)]);
  assert.equal(rows[1].key,missing);
  assert.equal(rows[1].resolution,'unavailable');
  assert.deepEqual(rows.slice(2,5).map(r=>r.manifest.id),[snapshot.id,root.id,other.id]);
  assert.equal(rows[4].reactorCount,1);
  assert.equal(rows[5].manifest.id,fallback.id);
  assert.equal(rows[5].source,'followed-author');
  const count=requests.length;
  const cached=await picks('repeat',pk(1));
  assert.equal(cached.at(-1).rows[0].reactorCount,3);
  assert.equal(requests.length,count,'repeat should use the fresh activity cache');
  const switched=(await picks('secondary',pk(12))).at(-1);
  assert.equal(switched.rows.length,1);
  assert.equal(switched.rows[0].manifest.id,other.id);
  assert.equal(switched.rows[0].source,'followed-author');
  const signedOut=(await picks('signed-out','')).at(-1);
  assert.deepEqual(signedOut.rows,[]);
  assert.equal(forbidden,0);
  assert.equal(await page.evaluate(()=>window.inbox.filter(m=>m.t==='fixture.guard').length),0);
  assert(requests.some(r=>r.filters.some(f=>f.ids?.includes(old.id))));
  assert(requests.some(r=>r.filters.some(f=>f['#d']?.includes('one:tool'))));
  for(const f of requests.flatMap(r=>r.filters)) {
    assert(f.limit>=1&&f.limit<=200,JSON.stringify(f));
    assert(!f.authors||f.authors.length<=240);
    assert(!f.ids||f.ids.length<=64);
  }
  await page.waitForTimeout(500);
  assert(requests.every(r=>r.closed),'finite reads must close');
  console.log('ok napplet-picks-loopback: '+requests.length+' finite REQ across '+new Set(requests.map(r=>r.path)).size+' relays; ranked, deduped, resolved, fallback, isolated');
} finally {
  await browser?.close();
  for(const socket of wss.clients) socket.terminate();
  await new Promise(resolve=>wss.close(resolve));
  await new Promise(resolve=>server.close(resolve));
}
