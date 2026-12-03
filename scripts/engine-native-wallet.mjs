// Read-only loopback conformance. Uses a simulated NUT-07 endpoint, NOT a full Cashu mint.
// No real Lightning, minting, spending or public services. Keys stay disposable.
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import bundle from 'playwright-core/lib/utilsBundle';
import { secp256k1, schnorr } from '@noble/curves/secp256k1.js';
import { fakeRelay } from './browser-relay.mjs';
import { listFixture } from './engine-private-list-fixture.mjs';
import { listClient } from './engine-private-list-client.mjs';
const pkg=resolve(process.env.LAVA89_ENGINE_PKG??'tmp/engine-pkg');
const assert=(condition,label)=>{if(!condition)throw Error(label);console.log('ok '+label);};
const boot=`const WS=self.WebSocket, fetch0=self.fetch;
self.WebSocket=class extends WS{constructor(url,...args){
if(new URL(url).origin!==self.location.origin.replace('http:','ws:'))throw Error('fixture blocks external socket');super(url,...args);}};
self.fetch=(input,...args)=>{if(new URL(typeof input==='string'?input:input.url,self.location.href).origin!==self.location.origin)
throw Error('fixture blocks external fetch');return fetch0(input,...args);};
import init,{start} from './lava89_engine.js';
const queued=[];self.onmessage=e=>queued.push(e);await init();self.engineHandle=start();
const input=self.onmessage;for(const e of queued)input(e);`;
const fake=fakeRelay();
const states=new Map();
let mintChecks=0, server, sockets, browser, fixture;
function hashToCurve(secret) {
  const hash=createHash('sha256').update('Secp256k1_HashToCurve_Cashu_').update(secret).digest();
  for(let i=0;i<256;i++){
    const counter=Buffer.alloc(4);counter.writeUInt32LE(i);
    const compressed='02'+createHash('sha256').update(hash).update(counter).digest('hex');
    try{secp256k1.Point.fromHex(compressed);return compressed;}catch{}
  }
  throw Error('fixture hash-to-curve');
}
try{
  fixture=await listFixture();
  server=createServer(async(req,res)=>{
    const path=new URL(req.url,'http://fixture').pathname;
    if(path==='/')return res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><title>Wallet fixture</title>');
    if(path==='/worker.js')return res.writeHead(200,{'content-type':'text/javascript'}).end(boot);
    if(path==='/v1/checkstate' && req.method==='POST'){
      let input='';for await(const data of req){input+=data;if(input.length>64*1024){res.writeHead(413).end();return;}}
      try{
        const {Ys}=JSON.parse(input);
        if(!Array.isArray(Ys)||Ys.length>128||Ys.some(y=>!states.has(y)))return res.writeHead(400).end();
        mintChecks++;
        return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({states:Ys.map(Y=>({Y,state:states.get(Y),witness:null}))}));
      }catch{return res.writeHead(400).end();}
    }
    if(!['/lava89_engine.js','/lava89_engine_bg.wasm'].includes(path))return res.writeHead(404).end();
    try{res.writeHead(200,{'content-type':path.endsWith('.wasm')?'application/wasm':'text/javascript'}).end(await readFile(join(pkg,path)));}catch{res.writeHead(404).end();}
  });
  await new Promise((ok,bad)=>{server.once('error',bad);server.listen(0,'127.0.0.1',ok);});
  const origin='http://127.0.0.1:'+server.address().port, relay=origin.replace('http:','ws:')+'/';
  sockets=new bundle.wsServer({server});
  sockets.on('connection',(socket,req)=>{
    if(req.url==='/bunker')return fixture.relay(socket);
    fake.route({send:raw=>socket.readyState===1&&socket.send(raw),onMessage:fn=>socket.on('message',fn),onClose:fn=>socket.on('close',fn)});
  });
  const pubkey=fixture.first.pubkey, at=Math.floor(Date.now()/1000)-20;
  const walletKey=randomBytes(32), walletPublic=Buffer.from(schnorr.getPublicKey(walletKey)).toString('hex');
  const proof=(secret,amount,state)=>{
    states.set(hashToCurve(secret),state);
    return {id:'0000000000000001',amount,secret,C:'0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'};
  };
  async function event(kind,content,tags=[],encrypt=true,offset=0){
    const data=encrypt?(await fixture.call({crypto:{operation:'nip44.encrypt',peer:pubkey,data:JSON.stringify(content)}})).value:content;
    return fixture.call({kind,pubkey,created_at:at+offset,tags,content:data});
  }
  const wallet=await event(17375,[['privkey',walletKey.toString('hex')],['mint',origin]]);
  walletKey.fill(0);
  const info=await event(10019,'',[['pubkey',walletPublic],['relay',relay],['mint',origin,'sat']],false);
  const kept=proof('fixture-keep',4,'UNSPENT'), spent=proof('fixture-spent',8,'SPENT'), pending=proof('fixture-pending',2,'PENDING');
  const old=await event(7375,{mint:origin,proofs:[kept,proof('fixture-old',16,'SPENT')]});
  const rolled=await event(7375,{mint:origin,proofs:[kept,spent,pending],del:[old.id]},[],true,1);
  const deleted=await event(7375,{mint:origin,proofs:[proof('fixture-deleted',32,'UNSPENT')]});
  const tombstone=await event(5,'',[['e',deleted.id],['k','7375']],false,2);
  const history=await event(7376,[['direction','in'],['amount','4'],['e',rolled.id,'','created']]);
  const relays=await event(10002,'',[['r',relay]],false);
  for(const item of [...fixture.first.events, wallet, info, old, rolled, deleted, tombstone, history, relays])fake.add(item);
  const base=process.env.HOME+'/.cache/ms-playwright';
  const binary=process.env.LAVA89_CHROME??join(base,(await readdir(base)).filter(n=>n.startsWith('chromium-')).sort().pop(),'chrome-linux64/chrome');
  browser=await chromium.launch({executablePath:binary,args:['--no-sandbox']});
  for(const kind of ['local','remote']){
    const client=await listClient({browser,origin,fixture,fake,kind});
    try{
      await client.send({t:'wallet.watch',req:'wallet-test',account:pubkey});
      const output=await client.until(ms=>ms.some(m=>m.t==='wallet.state'&&m.req==='wallet-test'&&m.state.phase!=='loading'),false,90000);
      const state=output.filter(m=>m.t==='wallet.state'&&m.req==='wallet-test').at(-1).state;
      assert(state.phase==='ready',kind+' discovery/decrypt (phase '+state.phase+')');
      assert(state.nutzapInfo.phase==='ready'&&state.activity.length===1,kind+' 10019 and history');
      const mint=state.mints.find(m=>m.url===origin);
      assert(mint?.available===4&&mint.spent===8&&mint.pending===2,kind+' mint state, rollover and deletion');
      assert(!JSON.stringify(state).includes('fixture-keep')&&!JSON.stringify(state).includes('"secret"'),kind+' projection contains no proof plaintext');
      await client.act({a:'account.add',how:'create'});
      const switched=await client.until(ms=>ms.some(m=>m.t==='wallet.state'&&m.req==='wallet-test'&&m.state.phase==='signed-out'));
      assert(switched.filter(m=>m.t==='wallet.state'&&m.req==='wallet-test').at(-1).state.mints.length===0,kind+' switch clears balance');
      await client.act({a:'account.use',pubkey});
      await client.send({t:'wallet.watch',req:'wallet-second',account:pubkey});
      await client.until(ms=>ms.some(m=>m.t==='wallet.state'&&m.req==='wallet-second'&&m.state.phase==='ready'),false,90000);
      await client.act({a:'account.remove',pubkey});
      await client.until(ms=>ms.some(m=>m.t==='wallet.state'&&m.req==='wallet-second'&&m.state.phase==='signed-out'));
      assert(true,kind+' removal clears account-bound watcher');
    }finally{await client.close();}
  }
  assert(mintChecks>=2,'two independent clients queried simulated NUT-07 mint');
  assert(fake.published.length===0,'wallet discovery publishes no events');
}finally{
  await browser?.close();await fixture?.close();
  if(sockets){for(const s of sockets.clients)s.terminate();await new Promise(ok=>sockets.close(ok));}
  if(server?.listening)await new Promise(ok=>server.close(ok));
}
