import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const require=createRequire('/home/coder/workspace/lava89-timer-napplet-20261202/web/package.json'),{ chromium,webkit }=require('playwright-core');
const root='/home/coder/workspace/lava89-timer-napplet-20261202/napplets',names=['timer'];
// Exact baseline from web/src/napplets/napplet-document.ts; the real trusted bootstrap is replaced by a shell-domain fixture.
const csp=["default-src 'none'","script-src 'unsafe-inline' 'wasm-unsafe-eval'","style-src 'unsafe-inline'",'img-src data: blob:','font-src data:',"connect-src 'none'","worker-src 'none'","child-src 'none'","frame-src 'none'","media-src 'none'","object-src 'none'","manifest-src 'none'","base-uri 'none'","form-action 'none'"].join('; ');
const raw=readFileSync('/home/coder/workspace/lava89-timer-napplet-20261202/web/src/napplets/napplet-document.ts','utf8');
for(const rule of csp.split('; '))if(!raw.includes(rule.replaceAll("'",'\\\''))&&!raw.includes(rule))throw Error('CSP baseline changed: '+rule);
const theme={background:'#1a1d21',text:'#e7e5df',primary:'#8fb4e3',seal:'#ec6a4f',raised:'#21252a',line:'#2a2f35',faint:'#8c8b85'};
const bootstrap=`window.__status={ready:true,published:0,stored:0};window.napplet={
 theme:{get:async()=>({colors:${JSON.stringify(theme)},lang:'ja-JP'}),onChanged:()=>{}},
 identity:{getPublicKey:async()=>('a'.repeat(64)),getProfile:async()=>({pubkey:'a'.repeat(64)}),onChanged:()=>{}},
 relay:{queryWindow:async()=>({complete:true,events:[{id:'1'}]}),query:async()=>[],publish:async()=>{window.__status.published++},subscribe:()=>({onEvent:()=>{},onEose:fn=>setTimeout(fn,45),onClosed:()=>{},close:()=>{}})},
 storage:{getItem:async()=>null,setItem:async()=>{window.__status.stored++},removeItem:async()=>{},instance:{getItem:async()=>null,setItem:async()=>{window.__status.stored++}}},
 intent:{open:async()=>{}}
}`;
const htmlEsc=s=>s.replaceAll('&','&amp;').replaceAll('"','&quot;');
const results=[];
for(const [browserName,browserType] of [['chromium',chromium],['webkit',webkit]]){
 let browser;
 try{browser=await browserType.launch({headless:true,args:browserName==='chromium'?['--no-sandbox','--disable-dev-shm-usage']:[]})}catch(e){console.error('Launch failure',browserName,e);process.exitCode=1;continue}
 try{
 for(const name of names){const page=await browser.newPage({viewport:{width:390,height:700},colorScheme:'dark'}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  await page.goto('about:blank');const rawHtml=readFileSync(path.join(root,name+'.html'),'utf8');
  const source=`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${htmlEsc(csp)}"><script>${bootstrap}</script>${rawHtml}`;
  await page.setContent('<iframe sandbox="allow-scripts" id="nap" style="border:0;width:100%;height:700px"></iframe>');
  await page.locator('#nap').evaluate((el,srcdoc)=>el.srcdoc=srcdoc,source);
  const child=page.frameLocator('#nap');const locator=name==='clock'?'#time':name==='daily-note'?'#draft':name==='timer'?'#tForm':'canvas';
  try{await child.locator(locator).first().waitFor({timeout:8000})}catch(e){errors.push('no rendered control: '+e.message.slice(0,110))}
  const frame=page.frames().find(f=>f!==page.mainFrame());
  const info=frame?await frame.evaluate(()=>({opaque:self.origin==='null',ready:!!window.__status?.ready,caption:document.body?.innerText?.slice(0,70),width:document.documentElement.scrollWidth,innerWidth:innerWidth})).catch(e=>({error:e.message})):null;
  if(!info?.opaque)errors.push('sandbox not opaque');if(!info?.ready)errors.push('bootstrap unavailable');if(info?.width>info?.innerWidth+2)errors.push('horizontal overflow');
  results.push({browser:browserName,name,errors,info});console.log(JSON.stringify({browser:browserName,name,errors,info}));await page.close();
 }
 }finally{await browser.close()}
}
writeFileSync('/home/coder/workspace/lava89-timer-napplet-20261202/reports/lava89-timer-napplet/sandbox-results.json',JSON.stringify(results,null,2)+'\n');
console.log('SANDBOX',results.length,'FAIL',results.filter(x=>x.errors.length).length);if(results.some(x=>x.errors.length))process.exitCode=1;
