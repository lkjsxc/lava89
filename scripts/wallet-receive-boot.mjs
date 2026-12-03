// Worker test-only interception of mint and publication boundaries.
export function boot(mintOrigin, feeMintOrigin, addressMode = false) {
	return `const WS=self.WebSocket, fetch0=self.fetch;
let stage='', historySends=0, paymentSends=0, pendingY='', quoteState='', clockShift=0;
const origin0=self.performance.timeOrigin;
Object.defineProperty(self.performance,'timeOrigin',{get:()=>origin0+clockShift});
const mark=(name)=>self.postMessage({t:'fixture-stage',stage:name});
self.WebSocket=class extends WS{
 constructor(url,...args){if(new URL(url).origin!==self.location.origin.replace('http:','ws:'))throw Error('blocked socket');super(url,...args);}
 send(raw){
  const frame=JSON.parse(raw);
  if(frame[0]==='EVENT' && frame[1]?.kind===9321 && stage==='before-payment'){mark(stage);return;}
  if(frame[0]==='EVENT' && frame[1]?.kind===9321)paymentSends++;
  if(stage==='after-payment'&&paymentSends===2&&frame[0]==='REQ'&&frame.slice(2).some(f=>f.kinds?.includes(9321))){mark(stage);return;}
  if(frame[0]==='EVENT' && frame[1]?.kind===7375 && stage==='before-publish'){mark(stage);return;}
  if(frame[0]==='EVENT' && frame[1]?.kind===7376)historySends++;
  if(stage==='after-publish'&&historySends===2&&frame[0]==='REQ'&&frame.slice(2).some(f=>f.kinds?.includes(17375))){mark(stage);return;}
  super.send(raw);
 }
};
self.fetch=async(input,...args)=>{
 const url=new URL(typeof input==='string'?input:input.url,self.location.href);
 if(${addressMode}&&url.origin==='https://withdraw.fixture.invalid'){
  const response=await fetch0(new Request(self.location.origin+'/lnurl-fixture'+url.pathname+url.search,input),...args);
  Object.defineProperty(response,'url',{value:url.href});
  return response;
 }
 if(![self.location.origin,...${JSON.stringify([mintOrigin, feeMintOrigin].filter(Boolean))}].includes(url.origin))throw Error('blocked fetch');
 if(url.pathname.startsWith('/v1/'))mark('mint-http');
 if(url.pathname==='/v1/mint/quote/bolt11'&&stage==='before-quote'){mark(stage);return new Promise(()=>{});}
 if(url.pathname==='/v1/mint/quote/bolt11')mark('quote-dispatched');
 if(url.pathname==='/v1/mint/bolt11'&&stage==='before-issue'){mark(stage);return new Promise(()=>{});}
 if(url.pathname==='/v1/mint/bolt11')mark('issue-dispatched');
 if(url.pathname==='/v1/swap'&&stage==='before-mint'){mark(stage);return new Promise(()=>{});}
 if(url.pathname==='/v1/swap')mark('swap-dispatched');
 if(url.pathname==='/v1/melt/bolt11'&&stage==='before-melt'){mark(stage);return new Promise(()=>{});}
 if(url.pathname==='/v1/melt/bolt11')mark('melt-dispatched');
 const flight=fetch0(input,...args);
 if(url.pathname==='/v1/melt/bolt11'&&stage==='after-melt-request'){mark(stage);await flight;return new Promise(()=>{});}
 const response=await flight;
 if(url.pathname==='/v1/melt/bolt11'&&stage==='after-melt-response'){mark(stage);return new Promise(()=>{});}
 if(url.pathname==='/v1/mint/quote/bolt11'&&stage==='after-quote'){mark(stage);return new Promise(()=>{});}
 if(url.pathname==='/v1/mint/bolt11'&&stage==='after-issue'){mark(stage);return new Promise(()=>{});}
 if(url.pathname==='/v1/swap'&&stage==='after-mint'){mark(stage);return new Promise(()=>{});}
 if(url.pathname.startsWith('/v1/mint/quote/bolt11/')&&quoteState){
  const data=await response.clone().json();
  if(data.state==='PAID')mark('quote-actual-paid');
  data.state=quoteState;
  const replaced=new Response(JSON.stringify(data),{status:200,headers:response.headers});
  Object.defineProperty(replaced,'url',{value:response.url});return replaced;
 }
 if(url.pathname==='/v1/checkstate'&&pendingY){
  const data=await response.clone().json();
  if(data.states?.some(s=>s.Y===pendingY)){for(const s of data.states)if(s.Y===pendingY)s.state='PENDING';
   const replaced=new Response(JSON.stringify(data),{status:200,headers:response.headers});Object.defineProperty(replaced,'url',{value:response.url});return replaced;}
 }
 return response;
};
import init,{start} from './lava89_engine.js';const queued=[];self.onmessage=e=>queued.push(e);await init();self.engineHandle=start();const input=self.onmessage;
self.onmessage=e=>{if(e.data?.t==='fixture-control'){stage=e.data.stage??'';historySends=0;paymentSends=0;pendingY=e.data.pendingY??'';quoteState=e.data.quoteState??'';clockShift=e.data.clockShift??0;mark('armed');}else input(e);};for(const e of queued)self.onmessage(e);`;
}
