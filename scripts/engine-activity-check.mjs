// Real WASM Worker, owned signed events, loopback-only relay.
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
const pk = seed => Buffer.from(schnorr.getPublicKey(Buffer.alloc(32, seed))).toString('hex');
function event(seed, kind, tags, content, age = 10) {
  const pubkey = pk(seed), created_at = now - age;
  const id = createHash('sha256').update(JSON.stringify([0,pubkey,created_at,kind,tags,content])).digest('hex');
  return { id, pubkey, created_at, kind, tags, content, sig: Buffer.from(schnorr.sign(Buffer.from(id,'hex'),Buffer.alloc(32,seed))).toString('hex') };
}
const note = event(4, 1, [], 'owned source note');
const like = event(2, 7, [['e',note.id],['p',note.pubkey]], '+', 5);
const reply = event(3, 1, [['e',note.id,'','reply'],['p',note.pubkey]], 'owned reply', 3);
const follows = event(1,3,[['p',pk(2)],['p',pk(3)]],'');
const catalog = [note,like,reply,follows];
const assets = new Map([
  ['/lava89_engine.js', await readFile('tmp/engine-pkg/lava89_engine.js')],
  ['/lava89_engine_bg.wasm', await readFile('tmp/engine-pkg/lava89_engine_bg.wasm')],
  ['/worker.js', actsBoot('/lava89_engine.js')],
]);
const requests = [];
const server = createServer((req,res) => {
  if (req.url === '/') return res.end('<!doctype html><title>Activity fixture</title>');
  if (req.url === '/relay') { res.setHeader('Content-Type','application/nostr+json'); return res.end(JSON.stringify({limitation:{max_limit:200}})); }
  const asset = assets.get(req.url);
  if (!asset) { res.statusCode=404; return res.end(); }
  res.setHeader('Content-Type',req.url.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
  res.end(asset);
});
const wss = new WebSocketServer({server,path:'/relay'});
let forbidden = 0;
wss.on('connection', socket => {
  socket.on('message', raw => {
    const [kind,id,...filters] = JSON.parse(String(raw));
    if (kind === 'CLOSE') {
      for (const req of requests) if (req.id === id && req.socket === socket) req.closed = true;
      return;
    }
    if (kind !== 'REQ' || requests.length >= 100) { forbidden++; return socket.close(); }
    requests.push({socket,id,filters,closed:false});
    for (const f of filters) for (const e of catalog.filter(e => matchesActFilter(e,f)).slice(0,f.limit ?? 200))
      socket.send(JSON.stringify(['EVENT',id,e]));
    socket.send(JSON.stringify(['EOSE',id]));
  });
});
let browser;
try {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = 'http://127.0.0.1:'+server.address().port;
  browser = await chromium.launch({headless:true, args:['--no-sandbox'], ...(process.env.LAVA89_CHROME ? {executablePath:process.env.LAVA89_CHROME}: {})});
  const page = await browser.newPage();
  await page.goto(origin);
  await page.evaluate(() => {
    window.inbox = [];
    window.worker = new Worker('/worker.js',{type:'module'});
    window.worker.onmessage = e => { if(window.inbox.length < 1000) window.inbox.push(e.data); };
  });
  const send = data => page.evaluate(data => window.worker.postMessage(data),data);
  const result = async req => {
    await page.waitForFunction(req => window.inbox.some(m=>m.t==='activity'&&m.req===req&&!m.pending),req,{timeout:30000});
    return page.evaluate(req=>window.inbox.filter(m=>m.t==='activity'&&m.req===req),req);
  };
  await page.waitForFunction(()=>window.inbox.some(m=>m.t==='ready'),null,{timeout:15000});
  await send({t:'configure',config:{language:'en',heuristics:false,prefetch:false}});
  await send({t:'relays',relays:[{url:origin.replace('http:','ws:')+'/relay',read:true,write:false,search:false}]});
  await send({t:'activity',req:'react',query:{kind:'reactors',id:note.id,fetch:true}});
  const reactions = await result('react');
  assert.equal(reactions[0].pending,true);
  assert.equal(reactions.at(-1).rows[0].actors[0].author.pubkey,like.pubkey);
  const reads = requests.filter(r=>r.filters.some(f=>f.kinds?.includes(7)&&f['#e']?.includes(note.id)));
  assert.equal(reads.length,1);
  assert(reads[0].filters.every(f=>f.limit<=200));
  await send({t:'activity',req:'again',query:{kind:'reactors',id:note.id,fetch:true}});
  await result('again');
  assert.equal(requests.filter(r=>r.filters.some(f=>f.kinds?.includes(7)&&f['#e']?.includes(note.id))).length,1);
  const start = requests.length;
  await send({t:'activity',req:'following',query:{kind:'following',account:pk(1),fetch:true}});
  const following = await result('following');
  const row = following.at(-1).rows.find(r=>r.id===note.id);
  assert.equal(row.actor.pubkey,reply.pubkey);
  assert.equal(row.others,1);
  assert.equal(row.note.id,note.id);
  const finite = requests.slice(start);
  assert(finite.length>=2 && finite.length<=8, 'following REQ count '+finite.length);
  for (const f of finite.flatMap(r=>r.filters)) {
    assert(f.limit>=1 && f.limit<=200);
    assert(!f.authors || f.authors.length<=400);
    assert(!f.ids || f.ids.length<=120);
    if (f.kinds?.includes(7) || f.kinds?.includes(9735)) assert(f.since && f.until && f.until-f.since<=604800);
  }
  await page.waitForTimeout(400);
  assert(reads.every(r=>r.closed),'reactor REQ closed');
  assert(finite.every(r=>r.closed),'following REQs closed');
  assert.equal(forbidden,0);
  assert.equal(await page.evaluate(()=>window.inbox.filter(m=>m.t==='fixture.guard').length),0);
  console.log('activity loopback: reactors REQ='+reads.length+', following REQ='+finite.length+', finite close/limit checks passed');
} finally {
  await browser?.close();
  for (const socket of wss.clients) socket.terminate();
  await new Promise(resolve=>wss.close(resolve));
  await new Promise(resolve=>server.close(resolve));
}
