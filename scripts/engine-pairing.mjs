// Real WASM and a fresh loopback relay/store. Pairing secrets never enter logs.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright-core';
import bundle from 'playwright-core/lib/utilsBundle';
import { fakeRelay } from './browser-relay.mjs';
import { fakeBunker } from './browser-bunker.mjs';
import { authorizationClient } from './engine-bunker-auth-client.mjs';
const pkg = resolve(process.env.LAVA89_ENGINE_PKG ?? 'tmp/engine-pkg');
const boot = `const NativeSocket=self.WebSocket;self.WebSocket=class extends NativeSocket{
constructor(url,protocols){if(new URL(url).origin!==self.location.origin.replace('http:','ws:'))throw Error('pair fixture blocks public socket');super(url,protocols);}};
const nativeFetch=self.fetch.bind(self);self.fetch=(input,init)=>{const url=new URL(typeof input==='string'?input:input.url??input,self.location);if(url.origin!==self.location.origin)return Promise.reject(Error('pair fixture blocks public HTTP'));return nativeFetch(input,init);};
import init,{start_port_host} from './lava89_engine.js';const queued=[];self.onmessage=e=>queued.push(e);await init();const handle=start_port_host(),input=self.onmessage;
self.onmessage=e=>{const reply=value=>self.postMessage({...value,fixtureRequest:e.data?.fixtureRequest});
if(e.data?.t==='fixture.relays'){handle.set_pairing_test_relays(e.data.urls);reply({ok:true});}
else if(e.data?.t==='fixture.clock'){handle.advance_time(e.data.ms);reply({ok:true});}
else input(e);};for(const e of queued)self.onmessage(e);`;
let server, sockets, browser, context, fixture, c;
const relay = fakeRelay();
const check = (name, ok) => { if (!ok) throw Error(name); console.log('ok '+name); };
const latest = messages => messages.filter(m=>m.t==='signer.pairing').at(-1);
async function state(client, predicate, owner = 0) {
  return latest(await client.until(ms => predicate(latest(ms)), owner));
}
async function waitFor(predicate, name) {
  const deadline = Date.now()+10_000;
  while (Date.now()<deadline) {
    if (predicate()) return;
    await new Promise(ok=>setTimeout(ok,20));
  }
  throw Error(name);
}
try {
  fixture = await fakeBunker();
  server = createServer(async(req,res)=>{
    if (req.url==='/') return res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><title>Pairing fixture</title>');
    if (req.url==='/auth-worker.js') return res.writeHead(200,{'content-type':'text/javascript'}).end(boot);
    if (!['/lava89_engine.js','/lava89_engine_bg.wasm'].includes(req.url)) return res.writeHead(404).end();
    try { res.writeHead(200,{'content-type':req.url.endsWith('.wasm')?'application/wasm':'text/javascript'}).end(await readFile(join(pkg,req.url))); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise((ok,bad)=>{server.once('error',bad);server.listen(0,'127.0.0.1',ok);});
  const origin='http://127.0.0.1:'+server.address().port, ws=origin.replace('http:','ws:');
  sockets = new bundle.wsServer({server});
  sockets.on('connection',(socket,req)=>{
    if (req.url==='/signer') return fixture.route(socket);
    relay.route({send:raw=>socket.readyState===1&&socket.send(raw),onMessage:fn=>socket.on('message',fn),onClose:fn=>socket.on('close',fn)});
  });
  browser=await chromium.launch({executablePath:process.env.LAVA89_CHROME??process.env.HOME+'/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome',args:['--no-sandbox']});
  context=await browser.newContext();
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const attach=async()=>{
    const c=await authorizationClient(context,origin);
    await c.control('fixture.relays',{urls:[ws+'/signer']});
    await c.send(0,{t:'relays',relays:[{url:ws,read:true,write:true,search:true}]});
    return c;
  };
  c=await attach();
  const start = {a:'account.add',how:'pair-start'}, cancel = {a:'account.add',how:'pair-cancel'};
  check('start commits a connection URI',(await c.act(start,1)).ok);
  const first=await state(c,m=>m?.phase==='waiting'&&!!m.uri,1);
  const client=new URL(first.uri).hostname;
  check('fixture uses only its local relay',new URL(first.uri).searchParams.get('relay')===ws+'/signer');
  await waitFor(()=>fixture.listening(client),'initial subscription not open');
  await fixture.pair(first.uri,false);
  await c.page.waitForTimeout(150);
  check('wrong secret causes no account discovery',fixture.calls.length===0 && (await c.all(1)).every(m=>m.t!=='accounts'||!m.active));
  // Kill the whole host, not just a view. Account CAS is the durable authority.
  await c.close(); await waitFor(()=>!fixture.listening(client),'old host subscription did not close'); c=await attach();
  const resumed=await state(c,m=>m?.phase==='waiting'&&!!m.uri,1);
  check('fresh Worker resumes the exact committed URI',resumed.uri===first.uri&&resumed.expiresAt===first.expiresAt);
  await c.send(1,{t:'signer.pairing.watch'});
  await waitFor(()=>fixture.listening(client),'resumed subscription not open');
  // Holding the lookup proves the accepted peer is durable, independently of connect-event replay.
  fixture.hold(true);
  await fixture.pair(resumed.uri);
  await state(c,m=>m?.phase==='waiting'&&!m.uri,1);
  await waitFor(()=>fixture.waiting()>0,'account lookup did not start');
  check('accepted peer retired the connect token before account lookup',fixture.waiting()>0);
  await c.close(); fixture.hold(false); c=await attach();
  await c.send(1,{t:'signer.pairing.watch'});
  await c.until(ms=>ms.some(m=>m.t==='accounts'&&m.active===fixture.pubkey&&m.accounts.some(a=>a.signer==='remote')),1);
  check('second fresh Worker completes bound signer without replaying connect',fixture.calls.some(x=>x.method==='get_public_key'&&x.client===client));
  await state(c,m=>m?.phase==='idle',1);
  const result=await c.act({a:'publish',as:fixture.pubkey,what:{k:'note',draft:{text:'pair fixture publication'}}},1);
  check('paired account signs and publishes through the normal remote path',result.ok&&fixture.calls.some(x=>x.method==='sign_event'&&x.client===client)&&relay.published.some(e=>e.pubkey===fixture.pubkey&&e.content==='pair fixture publication'));
  // Cancellation, a fresh client key, and absolute expiry.
  check('new pairing starts',(await c.act(start,1)).ok);
  const second=await state(c,m=>m?.phase==='waiting'&&!!m.uri,1);
  check('new pairing has a different client',new URL(second.uri).hostname!==client);
  await waitFor(()=>fixture.listening(new URL(second.uri).hostname),'second subscription not open');
  check('cancel commits retirement',(await c.act(cancel,1)).ok);
  await state(c,m=>m?.phase==='idle',1);
  await waitFor(()=>!fixture.listening(new URL(second.uri).hostname),'cancelled socket still open');
  await fixture.pair(second.uri);
  check('cancelled URI cannot initiate another RPC',fixture.calls.filter(x=>x.method==='get_public_key').length===1);
  check('retry starts',(await c.act(start,1)).ok);
  await state(c,m=>m?.phase==='waiting'&&!!m.uri,1);
  await c.control('fixture.clock',{ms:301_000});
  await state(c,m=>m?.phase==='expired',1);
  check('absolute expiry retires pairing',true);
  for (const id of [0,1]) for (const m of await c.all(id)) {
    if (m.t!=='signer.pairing') continue;
    check('pairing wire shape',m.phase==='waiting'?Number.isFinite(m.expiresAt)&&(m.uri===undefined||m.uri.startsWith('nostrconnect://')):['idle','expired'].includes(m.phase)&&m.uri===undefined);
  }
  console.log('ok real-worker-pairing');
} catch(error) {
  // Error strings contain assertion names only, never the URI or private keys.
  console.error(error instanceof Error ? error.message : 'pair fixture failed');
  process.exitCode=1;
} finally {
  for (const cleanup of [()=>c?.close(),()=>context?.close(),()=>browser?.close(),()=>fixture?.close()])
    try { await cleanup(); } catch { /* preserve the initial failure */ }
  sockets?.close();
  server?.closeAllConnections();
  server?.close();
}
