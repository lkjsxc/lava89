// Publication proof using the production WASM Worker and an isolated loopback relay.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { WebSocketServer } from 'ws';
import { matchesActFilter } from './engine-acts-relay.mjs';

const created_at = Math.floor(Date.now() / 1000) - 30;
function signed(seed, kind, tags, content) {
  const secret = Buffer.alloc(32, seed);
  const pubkey = Buffer.from(schnorr.getPublicKey(secret)).toString('hex');
  const id = createHash('sha256').update(JSON.stringify([0,pubkey,created_at,kind,tags,content])).digest('hex');
  return { id, pubkey, created_at, kind, tags, content, sig: Buffer.from(schnorr.sign(Buffer.from(id,'hex'),secret)).toString('hex') };
}
const note = signed(3,1,[],'fixture');
const reaction = signed(4,7,[['e',note.id],['p',note.pubkey],['k','1']],'+');
const repost = signed(4,6,[['e',note.id],['p',note.pubkey]],JSON.stringify(note));
const catalog = [note,reaction,repost], publications = [], active = new Map(), failures = [];
let requests = 0;
const boot = `const queue=[];self.onmessage=e=>queue.push(e);
const native=WebSocket; self.WebSocket=class extends native {
 constructor(url,...rest) {const u=new URL(url);if(u.origin!==location.origin.replace('http:','ws:')||u.pathname!=='/relay')throw Error('blocked socket');super(url,...rest);}
};const fetcher=fetch;self.fetch=(input,...rest)=>{if(new URL(typeof input==='string'||input instanceof URL?String(input):input.url,location.href).origin!==location.origin)throw Error('blocked fetch');return fetcher(input,...rest);};
const {default:init,start}=await import('/lava89_engine.js');await init();self.handle=start();for(const event of queue)self.onmessage(event);`;
const assets = new Map([
  ['/lava89_engine.js', await readFile('tmp/engine-pkg/lava89_engine.js')],
  ['/lava89_engine_bg.wasm', await readFile('tmp/engine-pkg/lava89_engine_bg.wasm')],
  ['/worker.js', boot],
]);
const server = createServer((req,res) => {
  if (req.url === '/') return res.end('<!doctype html><title>Act publication fixture</title>');
  if (req.url === '/relay') { res.setHeader('Content-Type','application/nostr+json'); return res.end(JSON.stringify({limitation:{max_limit:200}})); }
  const asset = assets.get(req.url);
  if (!asset) { res.statusCode=404; return res.end(); }
  res.setHeader('Content-Type',req.url.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
  res.end(asset);
});
const wss = new WebSocketServer({server,path:'/relay',maxPayload:128*1024});
const sendFrame = (socket, data) => socket.send(JSON.stringify(data));
wss.on('connection', socket => {
  const subscriptions = new Map();
  active.set(socket,subscriptions);
  socket.on('close',()=>active.delete(socket));
  socket.on('message', raw => {
    try {
      const [kind,value,...filters] = JSON.parse(String(raw));
      if (kind === 'CLOSE') { subscriptions.delete(value); return; }
      if (kind === 'REQ') {
        assert(++requests <= 256 && subscriptions.size < 64);
        subscriptions.set(value,filters);
        for(const f of filters) for(const e of catalog.filter(e=>matchesActFilter(e,f)).slice(0,Math.min(f.limit??200,200)))
          sendFrame(socket,['EVENT',value,e]);
        return sendFrame(socket,['EOSE',value]);
      }
      assert.equal(kind,'EVENT'); assert(publications.length<16);
      const e=value;
      const digest=createHash('sha256').update(JSON.stringify([0,e.pubkey,e.created_at,e.kind,e.tags,e.content])).digest('hex');
      assert.equal(e.id,digest);
      assert(schnorr.verify(Buffer.from(e.sig,'hex'),Buffer.from(e.id,'hex'),Buffer.from(e.pubkey,'hex')));
      if(!catalog.some(x=>x.id===e.id)){publications.push(e);catalog.push(e);}
      sendFrame(socket,['OK',e.id,true,'']);
      for(const [client,subs] of active) for(const [id,fs] of subs)
        if(fs.some(f=>matchesActFilter(e,f))) sendFrame(client,['EVENT',id,e]);
    } catch (error) { failures.push(String(error)); socket.close(); }
  });
});
let browser;
try {
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port, relay=origin.replace('http:','ws:')+'/relay';
  browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.LAVA89_CHROME?{executablePath:process.env.LAVA89_CHROME}:{})});
  const context=await browser.newContext({serviceWorkers:'block'});
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  const page=await context.newPage();
  await page.goto(origin);
  await page.evaluate(()=>{
    window.inbox=[];window.worker=new Worker('/worker.js',{type:'module'});
    window.worker.onmessage=({data})=>{
      // The one-time backup key returned on creation must not leave the page.
      if(data.t==='result'&&data.key) {const {key,...safe}=data;data=safe;}
      if(window.inbox.length<4000)window.inbox.push(data);
    };
  });
  const send=data=>page.evaluate(data=>window.worker.postMessage(data),data);
  const wait=async(predicate,arg,timeout=15000)=>page.waitForFunction(predicate,arg,{timeout});
  const result=async(req)=>{
    await wait(req=>window.inbox.some(m=>m.t==='result'&&m.req===req),req);
    return page.evaluate(req=>window.inbox.find(m=>m.t==='result'&&m.req===req),req);
  };
  await wait(()=>window.inbox.some(m=>m.t==='ready')&&window.inbox.some(m=>m.t==='accounts'));
  await send({t:'configure',config:{language:'en',heuristics:false,prefetch:false}});
  const relays=[{url:relay,read:true,write:true,search:false}];
  await send({t:'relays',relays});
  await send({t:'act',req:'account',action:{a:'account.add',how:'create'}});
  assert((await result('account')).ok);
  await wait(()=>window.inbox.some(m=>m.t==='accounts'&&m.active));
  const account=await page.evaluate(()=>window.inbox.findLast(m=>m.t==='accounts'&&m.active).active);
  await send({t:'relays',relays,account,defaults:[relay],usesDefaults:true});
  // A real profile subscription loads both acts and their terminal note.
  for (const [sub,show] of [['reactions','reactions'],['reposts','reposts']]) {
    await send({t:'open',sub,query:{source:'profile',pubkey:reaction.pubkey,show,account}});
    await send({t:'window',sub,anchor:'top',before:0,after:30});
  }
  for(const [sub,target] of [['reactions',reaction],['reposts',repost]]) {
    await wait(({sub,id})=>window.inbox.some(m=>m.sub===sub&&
      [...(m.rows??[]),...(m.ops??[]).flatMap(op=>op.row?[op.row]:op.rows??[])].some(r=>r.act?.id===id)),
      {sub,id:target.id},30000);
    for(const kind of ['reaction','repost']){
      const req=sub+'-'+kind;
      await send({t:'act',req,action:{a:'publish',as:account,what:{k:kind,id:target.id,...(kind==='reaction'?{emoji:'⭐'}:{})}}});
      const answer=await result(req);
      assert(answer.ok,JSON.stringify(answer.error));
      const emitted=publications.find(e=>e.id===answer.id)??publications.find(e=>e.kind===(kind==='reaction'?7:16)&&e.tags.some(t=>t[0]==='e'&&t[1]===target.id));
      assert(emitted,'relay received signed publication');
      assert.equal(emitted.pubkey,account);
      assert.equal(emitted.kind,kind==='reaction'?7:16);
      for(const tag of [['e',target.id],['p',target.pubkey],['k',String(target.kind)]])assert(emitted.tags.some(t=>t[0]===tag[0]&&t[1]===tag[1]));
      assert(!emitted.tags.some(t=>t[0]==='e'&&t[1]===note.id));
      if(kind==='repost')assert.equal(JSON.parse(emitted.content).id,target.id);
      else assert.equal(emitted.content,'⭐');
    }
  }
  // Independently query the relay again, not merely the publication capture.
  const recovered=await page.evaluate(async relay=>new Promise((resolve,reject)=>{
    const socket=new WebSocket(relay),events=[];
    const deadline=setTimeout(()=>{socket.close();reject(Error('relay read deadline'));},5000);
    socket.onopen=()=>socket.send(JSON.stringify(['REQ','readback',{kinds:[7,16],limit:20}]));
    socket.onmessage=({data})=>{const m=JSON.parse(data);if(m[0]==='EVENT')events.push(m[2]);if(m[0]==='EOSE'){clearTimeout(deadline);socket.close();resolve(events);}};
    socket.onerror=()=>{clearTimeout(deadline);reject(Error('relay read failed'));};
  }),relay);
  for(const e of publications.filter(e=>[7,16].includes(e.kind)))assert(recovered.some(x=>x.id===e.id));
  assert.equal(publications.filter(e=>[7,16].includes(e.kind)).length,4);
  assert.deepEqual(failures,[]);
  console.log('ok act targets loopback: four verified publications recovered from relay');
} finally {
  await browser?.close();
  for(const socket of wss.clients)socket.terminate();
  await new Promise(resolve=>wss.close(resolve));
  await new Promise(resolve=>server.close(resolve));
}
