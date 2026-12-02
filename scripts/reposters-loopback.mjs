// Finite activity reads using the production WASM Worker and an isolated read-only relay.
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
function signed(seed, kind, tags, content, at = created_at) {
  const created_at = at;
  const secret = Buffer.alloc(32, seed);
  const pubkey = Buffer.from(schnorr.getPublicKey(secret)).toString('hex');
  const id = createHash('sha256').update(JSON.stringify([0,pubkey,created_at,kind,tags,content])).digest('hex');
  return { id, pubkey, created_at, kind, tags, content, sig: Buffer.from(schnorr.sign(Buffer.from(id,'hex'),secret)).toString('hex') };
}
const note = signed(3,1,[],'fixture');
const old = signed(4,6,[['e',note.id],['p',note.pubkey]],JSON.stringify(note),created_at-3);
const newest = signed(4,6,[['e',note.id],['p',note.pubkey]],JSON.stringify(note),created_at-1);
const other = signed(5,6,[['e',note.id],['p',note.pubkey]],JSON.stringify(note),created_at-2);
const article = signed(3,30023,[['d','article']],'article');
const generic = signed(5,16,[['e',article.id],['p',article.pubkey],['k','30023']],JSON.stringify(article));
const nested = signed(6,16,[['e',newest.id],['p',newest.pubkey],['k','6']],JSON.stringify(newest));
const reaction = signed(6,7,[['e',note.id],['p',note.pubkey]],'+');
const catalog = [note,old,newest,other,article,generic,nested,reaction];
const failures = [], filtersSeen = [];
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
  if (req.url === '/') return res.end('<!doctype html><title>Reposters read fixture</title>');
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
  socket.on('message', raw => {
    try {
      const [kind,value,...filters] = JSON.parse(String(raw));
      if (kind === 'CLOSE') { subscriptions.delete(value); return; }
      if (kind === 'REQ') {
        assert(++requests <= 256 && subscriptions.size < 64);
        subscriptions.set(value,filters);
        filtersSeen.push(...filters);
        for(const f of filters) for(const e of catalog.filter(e=>matchesActFilter(e,f)).slice(0,Math.min(f.limit??200,200)))
          sendFrame(socket,['EVENT',value,e]);
        return sendFrame(socket,['EOSE',value]);
      }
      throw Error('read-only relay received '+kind);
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
  await wait(()=>window.inbox.some(m=>m.t==='ready')&&window.inbox.some(m=>m.t==='accounts'));
  await send({t:'configure',config:{language:'en',heuristics:false,prefetch:false}});
  const relays=[{url:relay,read:true,write:true,search:false}];
  await send({t:'relays',relays});
  const query = async (req, id, options = {}) => {
    await send({t:'activity',req,query:{kind:'reposters',id,...options}});
    await wait(req=>window.inbox.some(m=>m.t==='activity'&&m.req===req&&!m.pending),req,30000);
    const responses=await page.evaluate(req=>window.inbox.filter(m=>m.t==='activity'&&m.req===req),req);
    await send({t:'activity.close',req});
    return responses;
  };
  const answers=await query('first',note.id,{fetch:true,limit:1});
  assert(answers[0].pending && answers[0].rows.length===0);
  const first=answers.at(-1);
  assert.equal(first.next,1);
  assert.equal(first.rows.length,1);
  assert.equal(first.rows[0].act.id,newest.id);
  assert.equal(first.rows[0].act.eventKind,6);
  assert.equal(first.rows[0].author.pubkey,newest.pubkey);
  assert.equal(first.rows[0].at,newest.created_at*1000);
  const second=(await query('second',note.id,{offset:1,limit:1})).at(-1);
  assert.equal(second.rows.length,1);
  assert.equal(second.rows[0].act.id,other.id);
  assert.equal(second.next,null);
  const cached=await query('cached',note.id,{fetch:true});
  assert.equal(cached.length,1);
  assert.equal(cached[0].rows.length,2);
  const gen=(await query('generic',article.id,{fetch:true})).at(-1);
  assert.equal(gen.rows.length,1);
  assert.equal(gen.rows[0].act.id,generic.id);
  assert.equal(gen.rows[0].act.eventKind,16);
  const chain=(await query('nested',newest.id,{fetch:true})).at(-1);
  assert.equal(chain.rows.length,1);
  assert.equal(chain.rows[0].act.id,nested.id);
  assert(filtersSeen.some(f=>f.kinds?.includes(6)&&f.kinds?.includes(16)&&f['#e']?.includes(note.id)&&f.limit<=200));
  assert.deepEqual(failures,[]);
  console.log('ok reposters loopback: finite verified kind-6/16 reads, dedupe and cached paging');
} finally {
  await browser?.close();
  for(const socket of wss.clients)socket.terminate();
  await new Promise(resolve=>wss.close(resolve));
  await new Promise(resolve=>server.close(resolve));
}
