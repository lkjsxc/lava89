// Real production WASM, fresh browser account and TLS HTTP loopback only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:https';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';
import { schnorr } from '@noble/curves/secp256k1.js';

const scratch = await mkdtemp(join(tmpdir(), 'media-delete-'));
const pkg = resolve('tmp/engine-pkg');
const requests = [];
let browser, server;
let account, origin, nip96;
let discovery = 'same';
let redirect = false;
const hash = c => c.repeat(64);
const authTag = (event, name) => event.tags.filter(t => t[0] === name).map(t => t[1]);
function verify(req, kind, sha) {
  const auth = req.headers.authorization;
  assert(auth?.startsWith('Nostr '), 'missing auth');
  const event = JSON.parse(Buffer.from(auth.slice(6), 'base64').toString());
  const id = createHash('sha256').update(JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content])).digest('hex');
  assert.equal(event.id, id);
  assert.equal(event.pubkey, account);
  assert.equal(event.kind, kind);
  assert(schnorr.verify(Buffer.from(event.sig,'hex'), Buffer.from(id,'hex'), Buffer.from(account,'hex')));
  assert(Math.abs(event.created_at - Math.floor(Date.now()/1000)) <= 60);
  if (kind === 24242) {
    assert.deepEqual(authTag(event,'t'), ['delete']);
    assert.deepEqual(authTag(event,'x'), [sha]);
    assert.deepEqual(authTag(event,'expiration'), [String(event.created_at+300)]);
  } else {
    assert.deepEqual(authTag(event,'u'), [`${nip96}${req.url}`]);
    assert.deepEqual(authTag(event,'method'), ['DELETE']);
    assert.deepEqual(authTag(event,'payload'), []);
  }
}
const boot = `
import init, { start } from './lava89_engine.js';
const queued=[];
self.onmessage=e=>queued.push(e);
const realFetch=self.fetch.bind(self);
self.fetch=(request,...args)=>{
  const url=new URL(request.url??request, self.location.href);
  if (url.origin!==self.location.origin && url.origin!==self.location.origin.replace('127.0.0.1','nostr.build')) {
    self.postMessage({t:'unexpected-fetch',url:url.origin});
    return Promise.reject(new Error('fixture blocks non-loopback fetch'));
  }
  return realFetch(request,...args);
};
self.WebSocket=class { constructor(){throw Error('fixture blocks all relays');} };
await init();self.engineHandle=start();
for(const e of queued)self.onmessage(e);
`;
const errors = [];
try {
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout',join(scratch,'key.pem'),'-out',join(scratch,'cert.pem')], {stdio:'ignore'});
  server = createServer({ key: await readFile(join(scratch,'key.pem')), cert: await readFile(join(scratch,'cert.pem')) }, async (req,res) => {
    try {
      if (req.url === '/') return res.writeHead(200, {'content-type':'text/html'}).end('<!doctype html><title>Media deletion proof</title>');
      if (req.url === '/favicon.ico') return res.writeHead(204).end();
      if (req.url === '/preview/health') return res.writeHead(404).end();
      if (req.url === '/worker.js') return res.writeHead(200, {'content-type':'text/javascript'}).end(boot);
      if (['/lava89_engine.js','/lava89_engine_bg.wasm'].includes(req.url))
        return res.writeHead(200,{'content-type':req.url.endsWith('.wasm')?'application/wasm':'text/javascript'}).end(await readFile(join(pkg,req.url.slice(1))));
      const cors = {'access-control-allow-origin':'*','access-control-allow-methods':'GET, DELETE, OPTIONS','access-control-allow-headers':'authorization','access-control-max-age':'0'};
      requests.push({ method:req.method, url:req.url, host:req.headers.host, auth:!!req.headers.authorization });
      if (req.method === 'OPTIONS') {
        assert.equal(req.headers.authorization, undefined);
        return res.writeHead(204,cors).end();
      }
      if (req.url === '/.well-known/nostr/nip96.json') {
        assert.equal(req.method, 'GET');
        assert.equal(req.headers.authorization, undefined);
        const api_url = discovery === 'same' ? nip96+'/api/v1' : origin+'/wrong-origin';
        return res.writeHead(200, {...cors,'content-type':'application/json'}).end(JSON.stringify({api_url}));
      }
      assert.equal(req.method,'DELETE',`unexpected method on ${req.url}`);
      const isNip = req.headers.host === new URL(nip96).host;
      const sha = req.url.split('/').at(-1);
      assert.match(sha,/^[a-f0-9]{64}$/);
      assert.equal(req.url, (isNip ? '/api/v1/' : '/prefix/') + sha);
      verify(req,isNip?27235:24242,sha);
      if (redirect) return res.writeHead(302, {...cors, location: origin+'/redirected'}).end();
      const code = ({a:204,b:404,c:401,d:403,e:429,f:200})[sha[0]] ?? 200;
      return res.writeHead(code,cors).end();
    } catch (e) {
      errors.push(String(e));
      res.writeHead(500).end();
    }
  });
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  origin = `https://127.0.0.1:${server.address().port}`;
  nip96 = `https://nostr.build:${server.address().port}`;
  const base = join(process.env.HOME,'.cache/ms-playwright');
  const binary = process.env.LAVA89_CHROME ?? join(base,(await readdir(base)).filter(s=>s.startsWith('chromium-')).sort().pop(),'chrome-linux64/chrome');
  browser = await chromium.launch({executablePath:binary,args:['--no-sandbox','--no-proxy-server','--host-resolver-rules=MAP nostr.build 127.0.0.1']});
  const context = await browser.newContext({ignoreHTTPSErrors:true});
  const page = await context.newPage();
  await page.goto(origin);
  await page.evaluate(()=>{
    window.messages=[];
    window.worker=new Worker('/worker.js',{type:'module'});
    worker.onmessage=e=>messages.push(e.data);
    worker.postMessage({t:'relays',relays:[]});
  });
  const wait = (predicate,arg) => page.waitForFunction(predicate,arg,{timeout:15000});
  await wait(()=>messages.some(m=>m.t==='ready')&&messages.some(m=>m.t==='accounts'));
  let serial = 0;
  async function act(action) {
    const req = `media-${++serial}`;
    await page.evaluate(({req,action})=>worker.postMessage({t:'act',req,action}),{req,action});
    await wait(req=>messages.some(m=>m.t==='result'&&m.req===req),req);
    return page.evaluate(req=>messages.find(m=>m.t==='result'&&m.req===req),req);
  }
  assert.equal((await act({a:'account.add',how:'create'})).ok,true);
  await wait(()=>messages.some(m=>m.t==='accounts'&&m.active));
  account = await page.evaluate(()=>messages.filter(m=>m.t==='accounts').at(-1).active);
  assert.match(account,/^[0-9a-f]{64}$/);
  async function remove(url, sha256, status, httpStatus, protocol) {
    const result = await act({a:'media.delete',as:account,url,sha256});
    assert.equal(result.ok,status==='deleted',JSON.stringify(result));
    assert.equal(result.mediaDelete?.status,status,JSON.stringify(result));
    assert.equal(result.mediaDelete?.httpStatus,httpStatus);
    assert.equal(result.mediaDelete?.protocol,protocol);
    assert.deepEqual(errors,[]);
  }
  for (const [c,status,code] of [['a','deleted',204],['b','not-found',404],['c','unauthorized',401],['d','unauthorized',403],['e','rate-limited',429],['f','deleted',200]]) {
    await remove(`${origin}/prefix/${hash(c)}.png?size=1`,hash(c),status,code,'blossom');
  }
  assert.equal(requests.filter(r=>r.method==='DELETE').length,6);
  assert.equal(requests.filter(r=>r.url.includes('well-known')).length,0);
  console.log('ok signed Blossom DELETE: exact prefix, hash, signature, tags, 200/204/404/401/403/429');
  await remove(nip96+'/opaque.png',hash('a'),'deleted',204,'nip96');
  assert(requests.some(r=>r.method==='GET'&&r.host===new URL(nip96).host&&r.url.includes('well-known')&&!r.auth));
  assert(requests.some(r=>r.method==='DELETE'&&r.host===new URL(nip96).host&&r.url==='/api/v1/'+hash('a')));
  console.log('ok same-origin NIP-96 discovery and signed NIP-98 DELETE');
  const count=requests.length;
  await remove(origin+'/not-a-blob.png',hash('a'),'unsupported',undefined,null);
  await remove(origin+'/prefix/'+hash('a')+'.png',undefined,'unsupported',undefined,null);
  await remove(origin+'/prefix/'+hash('a')+'.png',hash('b'),'unsupported',undefined,null);
  await remove('https://unconfigured.invalid/opaque.png',hash('a'),'unsupported',undefined,null);
  assert.equal(requests.length,count);
  assert.equal(await page.evaluate(()=>messages.filter(m=>m.t==='unexpected-fetch').length),0);
  console.log('ok zero HTTP on unsupported host, missing or conflicting hash');
  discovery='cross';
  const deletes=requests.filter(r=>r.method==='DELETE').length;
  await remove(nip96+'/opaque.png',hash('a'),'unsupported',undefined,'nip96');
  assert.equal(requests.filter(r=>r.method==='DELETE').length,deletes);
  redirect=true;
  await remove(origin+'/prefix/'+hash('a')+'.png',hash('a'),'failed',undefined,'blossom');
  assert(!requests.some(r=>r.url==='/redirected'));
  console.log('ok cross-origin discovery and redirects refused without fallback');
} finally {
  await browser?.close();
  if (server) {server.closeAllConnections(); await new Promise(ok=>server.close(ok));}
  await rm(scratch,{recursive:true,force:true});
}
