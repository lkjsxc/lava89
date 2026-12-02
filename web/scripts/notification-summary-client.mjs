// Browser fixture: the actual page engine client and loopback-only SharedWorker bootstrap.
import { build } from 'esbuild';

export const client = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
import { createEngine } from './web/src/engine/client.ts';
const worker = new SharedWorker('/shared.js', {type:'module',name:'notification-summary'});
const port = worker.port;
const state = { wakes:0, accountMessages:0, rows:{} };
let receive;
port.onmessage = ({data}) => {
  if(data.t==='accounts') state.accountMessages++;
  receive?.(data);
};
const engine = createEngine({
  post(msg, transfer) {
    // Model two attached visible readers independent of headless tab focus.
    if(msg.t==='hint') msg={...msg,hint:{...msg.hint,pageHidden:false,idle:false}};
    port.postMessage(msg,transfer??[]);
  },
  listen(fn){receive=fn;},
  close(){port.close();}
});
port.start();
engine.accounts.subscribe(()=>state.wakes++);
const subs = new Map();
function open(name, query) {
  const sub = engine.open(query, {
    rows(rows){state.rows[name]=[...rows];},
    patch(ops) {
      const rows=state.rows[name]??=[];
      for(const op of ops) {
        if(op.op==='remove') {
          const i=rows.findIndex(r=>r.key===op.key);
          if(i>=0) rows.splice(i,1);
        } else if(op.op==='update') {
          const i=rows.findIndex(r=>r.key===op.row.key);
          if(i>=0) rows[i]=op.row;
        } else {
          const i=op.before===null?rows.length:rows.findIndex(r=>r.key===op.before);
          rows.splice(i<0?rows.length:i,0,...op.rows);
        }
      }
      state.rows[name]=rows;
    }
  });
  subs.set(name,sub);
  sub.visible(true);
}
window.fixture={state,engine,open,close(name){subs.get(name)?.close();subs.delete(name);delete state.rows[name];},
  relays(url){port.postMessage({t:'relays',relays:[{url,read:true,write:true,search:false}]});}};
`,
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  logLevel: 'silent',
});
export const boot = `
const queued=[]; self.onconnect=e=>queued.push(e);
const NativeSocket=self.WebSocket;
const allowed=self.location.origin.replace('http:','ws:')+'/relay';
self.WebSocket=class extends NativeSocket{
  constructor(url,...args){if(new URL(url).href!==allowed)throw Error('non-fixture socket');super(url,...args);}
};
const nativeFetch=self.fetch;self.fetch=(input,options)=>{
  const url=new URL(typeof input==='string'||input instanceof URL?String(input):input.url,self.location.href);
  if(url.origin!==self.location.origin) return Promise.reject(Error('non-fixture HTTP'));
  return nativeFetch(input,options);
};
const {default:init,start_shared}=await import('/lava89_engine.js');
await init();self.handle=start_shared();for(const e of queued)self.onconnect(e);
`;
