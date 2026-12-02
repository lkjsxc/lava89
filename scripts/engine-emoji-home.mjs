// Focused real Worker proof with a fresh, strictly loopback-only relay and signer fixture.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright-core';
import bundle from 'playwright-core/lib/utilsBundle';
import { fakeRelay } from './browser-relay.mjs';
import { fixtureProcess } from './engine-fixture-process.mjs';
import { workerBoot } from './engine-harness-boot.mjs';

const pkg = resolve(process.env.LAVA89_ENGINE_PKG ?? 'tmp/engine-pkg');
const requests = [];
const fake = fakeRelay({request: (_ws, _sub, filters) => { requests.push(...filters); return false; }});
let origin, browser, signer;
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://fixture').pathname;
  if (path === '/') return res.writeHead(200, {'content-type':'text/html'}).end('<!doctype html><title>Emoji catalog</title>');
  if (path === '/worker.js') return res.writeHead(200, {'content-type':'text/javascript'}).end(`const Socket=globalThis.WebSocket;globalThis.WebSocket=class extends Socket{constructor(url,protocols){if(new URL(url).origin!==${JSON.stringify(origin.replace('http:', 'ws:'))})throw new Error('non-owned relay');if(protocols===undefined)super(url);else super(url,protocols);}};` + workerBoot('/worker.js', origin));
  if (path === '/relay') return res.writeHead(200, {'content-type':'application/nostr+json'}).end('{}');
  if (!['/lava89_engine.js','/lava89_engine_bg.wasm'].includes(path)) return res.writeHead(404).end();
  try { res.writeHead(200, {'content-type':path.endsWith('.wasm')?'application/wasm':'text/javascript'}).end(await readFile(join(pkg,path))); }
  catch { res.end(); }
});
const sockets = new bundle.wsServer({server, path:'/relay'});
sockets.on('connection', ws => fake.route({send: text=>ws.send(text),onMessage: fn=>ws.on('message',fn),onClose:fn=>ws.on('close',fn)}));
const check = (name, ok) => { assert.ok(ok,name); console.log('ok '+name); };
try {
  await new Promise((ok,bad)=>{server.once('error',bad);server.listen(0,'127.0.0.1',ok);});
  origin = `http://127.0.0.1:${server.address().port}`;
  const relay = origin.replace('http:','ws:')+'/relay';
  process.env.LAVA89_PREBUILT_FIXTURES='1';
  signer = fixtureProcess('engine-fixtures',{stdio:['pipe','pipe','pipe']});
  signer.stderr.resume();
  const lines = createInterface({input:signer.stdout})[Symbol.asyncIterator]();
  const next = async value => { if(value!==undefined)signer.stdin.write(JSON.stringify(value)+'\n');const line=await lines.next();if(line.done)throw Error('fixture signer ended');return JSON.parse(line.value); };
  const maker = (await next()).note.pubkey;
  const at = Math.floor(Date.now()/1000)-10;
  const code = 'catalog-cat', url = 'https://images.test/catalog.png';
  const pack = await next({pubkey:maker,kind:30030,created_at:at,content:'',tags:[['d','catalog'],['title','Catalog cats'],['emoji',code,url]]});
  const old = await next({pubkey:maker,kind:30030,created_at:at-1,content:'',tags:[['d','catalog'],['title','Old revision'],['emoji','stale',url]]});
  const address = `30030:${maker}:catalog`;
  const cache = join(process.env.HOME,'.cache/ms-playwright');
  const binary = process.env.LAVA89_CHROME ?? join(cache,(await readdir(cache)).filter(n=>n.startsWith('chromium-')).sort().at(-1),'chrome-linux64/chrome');
  browser = await chromium.launch({executablePath:binary,args:['--no-sandbox']});
  const context = await browser.newContext({serviceWorkers:'block'});
  await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const page = await context.newPage();
  await page.goto(origin);
  await page.evaluate(()=>{
    window.messages=[];window.rows={};window.worker=new Worker('/worker.js',{type:'module'});
    window.worker.onmessage=({data:m})=>{
      // Do not retain the generated local account backup string.
      if(m.t==='result'&&m.key)m={...m,key:undefined};
      window.messages.push(m);
      if(m.t==='rows')window.rows[m.sub]=m.rows;
      if(m.t==='patch'){
        const rows=window.rows[m.sub]??[];
        for(const op of m.ops){
          if(op.op==='remove'){const i=rows.findIndex(r=>r.key===op.key);if(i>=0)rows.splice(i,1);}
          if(op.op==='update'){const i=rows.findIndex(r=>r.key===op.row.key);if(i>=0)rows[i]=op.row;}
          if(op.op==='insert'){const i=rows.findIndex(r=>r.key===op.before);rows.splice(i<0?rows.length:i,0,...op.rows);}
        }
        window.rows[m.sub]=rows;
      }
    };
  });
  const send = m=>page.evaluate(m=>window.worker.postMessage(m),m);
  const wait = (predicate,arg)=>page.waitForFunction(predicate,arg,{timeout:20000});
  const act = async (req,action)=>{await send({t:'act',req,action});await wait(req=>window.messages.some(m=>m.t==='result'&&m.req===req),req);return page.evaluate(req=>window.messages.find(m=>m.t==='result'&&m.req===req),req);};
  const open=async(sub,query)=>{await send({t:'open',sub,query});await send({t:'window',sub,anchor:'top',before:0,after:100});};
  const rows=sub=>page.evaluate(sub=>window.rows[sub]??[],sub);
  await wait(()=>window.messages.some(m=>m.t==='ready'));
  await send({t:'test.relays',relays:[relay]});
  await open('visitor',{source:'emoji-sets'});
  fake.add(old);fake.add(pack);
  for(let i=0;i<100&&!requests.some(f=>f.kinds?.includes(30030)&&!f.authors);i++)await page.waitForTimeout(50);
  check('signed-out discovery requests bounded public kind 30030',requests.some(f=>f.kinds?.includes(30030)&&!f.authors&&f.limit<=16));
  await wait(address=>window.rows.visitor?.some(r=>r.address===address&&r.title==='Catalog cats'),address);
  const found = (await rows('visitor')).filter(r=>r.address===address);
  check('live public set revisions deduplicate by address',found.length===1&&found[0].emojis[0].code===code&&found[0].naddr&&found[0].saved===false);
  check('local account creation', (await act('create',{a:'account.add',how:'create'})).ok);
  await wait(()=>window.messages.some(m=>m.t==='accounts'&&m.active));
  const account=await page.evaluate(()=>window.messages.filter(m=>m.t==='accounts').at(-1).active);
  await send({t:'test.relays',relays:[relay]});
  await send({t:'relays',relays:[{url:relay,read:true,write:true,search:true}]});
  const direct={type:'emoji',code:'own-cat',url:'https://images.test/own.png'};
  check('direct emoji signed and accepted', (await act('direct',{a:'emoji.edit',as:account,change:direct,on:true})).ok);
  await open('catalog',{source:'emoji-sets',account});
  await open('detail',{source:'emoji-sets',account,ref:found[0].naddr});
  await open('address',{source:'emoji-sets',account,ref:address});
  await open('picker',{source:'emoji',account});
  await wait(address=>['catalog','detail','address'].every(sub=>window.rows[sub]?.some(r=>r.address===address)),address);
  check('naddr and coordinate open exactly the same set',(await rows('detail')).length===1&&(await rows('address')).length===1&&(await rows('detail'))[0].address===address);
  const membership = async on=>{
    const req=on?'save':'remove';
    check(req+' signed and accepted',(await act(req,{a:'emoji.edit',as:account,change:{type:'set',reference:found[0].naddr},on})).ok);
    const list=fake.published.filter(e=>e.kind===10030&&e.pubkey===account).at(-1);
    check(req+' preserves direct emoji and changes only set membership',list.tags.some(t=>t[0]==='emoji'&&t[1]===direct.code&&t[2]===direct.url)&&list.tags.some(t=>t[0]==='a'&&t[1]===address)===on);
    await wait(({address,on})=>['catalog','detail','address'].every(sub=>window.rows[sub]?.some(r=>r.address===address&&r.saved===on))&&window.rows.picker?.some(r=>r.code==='own-cat')&&window.rows.picker.some(r=>r.source===address)===on,{address,on});
    check(req+' updates existing catalog, direct lookup and picker subscriptions',true);
  };
  await membership(true);await membership(false);
  const ownAddress = `30030:${account}:own-home`;
  const ownDraft = {identifier:'own-home', title:'Own Home', image:'https://images.test/cover.png', description:'Example', emojis:[{code:'home-cat',url}]};
  await open('mine',{source:'emoji-sets',account,scope:{type:'mine'}});
  await open('creator',{source:'emoji-sets',account,scope:{type:'author',pubkey:account}});
  await open('own-detail',{source:'emoji-sets',account,ref:ownAddress});
  await open('following',{source:'emoji-sets',account,scope:{type:'following'}});
  check('create kind 30030 accepted',(await act('own-create',{a:'emoji.set',as:account,change:{type:'save',draft:ownDraft}})).ok);
  await wait(a=>['mine','creator','own-detail','catalog'].every(s=>window.rows[s]?.some(r=>r.address===a&&r.title==='Own Home')),ownAddress);
  check('create updates mine, author, detail and catalog',fake.published.some(e=>e.kind===30030&&e.pubkey===account&&e.tags.some(t=>t[0]==='d'&&t[1]==='own-home')));
  check('following excludes non-followed set',!(await rows('following')).some(r=>r.address===address||r.address===ownAddress));
  check('edit kind 30030 accepted',(await act('own-edit',{a:'emoji.set',as:account,change:{type:'save',draft:{...ownDraft,title:'Edited Home',emojis:[{code:'home-dog',url}]}}})).ok);
  await wait(a=>['mine','creator','own-detail'].every(s=>window.rows[s]?.some(r=>r.address===a&&r.title==='Edited Home')),ownAddress);
  check('save own membership accepted',(await act('own-save',{a:'emoji.edit',as:account,change:{type:'set',reference:ownAddress},on:true})).ok);
  await wait(a=>window.rows.mine?.some(r=>r.address===a&&r.saved)&&window.rows.picker?.some(r=>r.source===a&&r.code==='home-dog'),ownAddress);
  check('delete own coordinate accepted',(await act('own-delete',{a:'emoji.set',as:account,change:{type:'delete',reference:ownAddress}})).ok);
  check('delete includes NIP-09 address',fake.published.some(e=>e.kind===5&&e.pubkey===account&&e.tags.some(t=>t[0]==='a'&&t[1]===ownAddress)));
  check('remove saved deleted set',(await act('own-remove',{a:'emoji.edit',as:account,change:{type:'set',reference:ownAddress},on:false})).ok);
  await wait(a=>['mine','creator','own-detail','catalog'].every(s=>!window.rows[s]?.some(r=>r.address===a))&&!window.rows.picker?.some(r=>r.source===a),ownAddress);
  for(const sub of ['visitor','catalog','detail','address','picker','mine','creator','own-detail','following'])await send({t:'close',sub});
  console.log('ok real Worker emoji discovery');
} finally {
  await browser?.close();signer?.stdin.end();signer?.kill();
  for(const ws of sockets.clients)ws.terminate();sockets.close();await new Promise(ok=>server.close(ok));
}
