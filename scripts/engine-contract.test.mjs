// Validate additive dependency errors through the exact shared TypeScript union.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
const message=error=>({t:'state',sub:'private',state:{
  phase:'live',relaysAsked:1,relaysAnswered:1,
  privateLists:{phase:error===undefined?'ready':'failed',pending:0,failed:error===undefined?0:1,
    ...(error===undefined?{}:{error})},
}});
test('indexed Failure.code accepts current declared errors',async()=>{
  const {validateReplies}=await import('./engine-contract.mjs');
  for(const code of ['signer-timeout','signer-refused','unsupported','offline','too-large'])
    assert.doesNotThrow(()=>validateReplies([message(code)]));
});
test('indexed Failure.code rejects undeclared and non-string errors',async()=>{
  const {validateReplies}=await import('./engine-contract.mjs');
  for(const code of ['not-a-declared-error',null,{},12])
    assert.throws(()=>validateReplies([message(code)]),/protocol shape mismatch \(payload redacted\)/);
});
test('optional dependency error remains optional',async()=>{
  const {validateReplies}=await import('./engine-contract.mjs');
  assert.doesNotThrow(()=>validateReplies([message(undefined)]));
  assert.doesNotThrow(()=>validateReplies([{t:'state',sub:'ordinary',
    state:{phase:'done',relaysAsked:1,relaysAnswered:1}}]));
});

test('Ready preserves old fields and accepts the optional fixed account failure',async()=>{
  const {validateReplies,protocolVersion}=await import('./engine-contract.mjs');
  const ready={t:'ready',version:protocolVersion,engine:'fixture'};
  assert.doesNotThrow(()=>validateReplies([ready,{...ready,accountError:{code:'internal'}}]));
});
test('Ready rejects non-contract account errors',async()=>{
  const {validateReplies,protocolVersion}=await import('./engine-contract.mjs');
  for(const accountError of [null,'internal',{}, {code:'offline'}, {code:12}])
    assert.throws(()=>validateReplies([{t:'ready',version:protocolVersion,engine:'fixture',accountError}]),/protocol shape mismatch \(payload redacted\)/);
});

const relayStats=observed=>({t:'stats',req:'route-observation',stats:{
  relays:[{url:'wss://fixture.invalid/',state:'idle',connectedSince:null,eventsReceived:0,
    duplicatesDropped:0,openSubscriptions:0,bytesIn:0,bytesOut:0,lastError:null,latencyMs:null,...observed}],
  totals:{eventsStored:0,cacheBytes:0,subscriptions:0,servedFromCache:0,servedFromNetwork:0},
  orchestration:{relaysCoveringFollowSet:0,requestsCoalesced:0},
}});
test('relay observations distinguish absent, inactive and measured counters',async()=>{
  const {validateReplies}=await import('./engine-contract.mjs');
  for(const observed of [{},{firstEventMs:null,requestUses:null,readTimeouts:null},
    {firstEventMs:44,requestUses:5,readTimeouts:1}])
    assert.doesNotThrow(()=>validateReplies([relayStats(observed)]));
});
test('nullable relay observations still reject invalid counter types',async()=>{
  const {validateReplies}=await import('./engine-contract.mjs');
  for(const key of ['firstEventMs','requestUses','readTimeouts'])
    for(const value of ['0',{},[],NaN,Infinity])
      assert.throws(()=>validateReplies([relayStats({[key]:value})]),/protocol shape mismatch/);
});

test('timeline clock buckets require exactly four numeric entries', async () => {
  const { validateReplies } = await import('./engine-contract.mjs');
  const timeline = (clock) => ({ t: 'timeline', sub: 'fixture', timeline: {
    newest: 4000, oldest: 1000, months: [], positions: [], supported: true, older: false, clock,
  } });
  assert.doesNotThrow(() => validateReplies([timeline([[4000, 1000, 0, 2]])]));
  for (const clock of [[[4000, 1000, 0]], [[4000, 1000, 0, '2']], [[4000, 1000, 0, 2, 1]]])
    assert.throws(() => validateReplies([timeline(clock)]), /protocol shape mismatch/);
});

test('extension signing validates numeric work weights and owned cancellations', async () => {
  const { validateReplies } = await import('./engine-contract.mjs');
  const sign = { t: 'sign', req: 'sample', pubkey: 'fixture', event: '{}', expiresAt: 1000 };
  assert.doesNotThrow(() => validateReplies([{ ...sign, weight: 16 }, { t: 'sign.cancel', req: 'sample' }]));
  for (const weight of [3, '16'])
    assert.throws(() => validateReplies([{ ...sign, weight }]), /protocol shape mismatch/);
});

test('recursive article blocks retain strict nested shapes', async () => {
  const { validateReplies } = await import('./engine-contract.mjs');
  const preview = text => ({t:'article.preview',req:'fixture',chars:12,blocks:[
    {k:'quote',blocks:[{k:'list',ordered:false,items:[[{k:'code',text}]]}]},
  ]});
  assert.doesNotThrow(() => validateReplies([preview('nested block')]));
  assert.throws(() => validateReplies([preview(12)]), /protocol shape mismatch/);
});

test('activity replies validate imported rows and their protocol dependencies', async () => {
  const { messageKinds, validateReplies } = await import('./engine-contract.mjs');
  assert.ok(messageKinds.includes('activity'));
  assert.ok(messageKinds.includes('activity.close'));
  const author = { pubkey: 'fixture', npub: 'fixture', name: 'Fixture' };
  const emoji = { emoji: ':Cat:', url: 'https://fixture.invalid/cat.png' };
  const reactor = { kind: 'reactors', key: 'cat', emoji, actors: [{ author, content: ':Cat:', at: 10, count: 1 }] };
  const following = { kind: 'following', key: 'note', id: 'note', actor: author, type: 'reaction', others: 0, at: 10 };
  const reply = (...rows) => ({ t: 'activity', req: 'fixture', rows, next: null, pending: false });

  const act = {
    id: 'repost', eventKind: 16, type: 'repost', actor: author,
    counts: { reactions: 0, reposts: 1 }, reactions: [],
    mine: { own: false, reposted: true },
  };
  const reposter = { kind: 'reposters', key: author.pubkey, author, at: 10, act };
  assert.doesNotThrow(() => validateReplies([reply(reactor, following, { ...following, emoji }, reposter)]));
  for (const row of [
    { ...reactor, emoji: undefined },
    { ...reactor, emoji: null },
    { ...reactor, emoji: { emoji: 12 } },
    { ...following, emoji: { emoji: 12 } },
    { ...following, actor: { ...author, name: 12 } },
    { ...reposter, act: undefined },
    { ...reposter, act: { ...act, counts: { reactions: '0', reposts: 1 } } },
    { ...reposter, at: '10' },
  ]) assert.throws(() => validateReplies([reply(row)]), /protocol shape mismatch/);
});

test('undeclared names in imported replies fail schema construction', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'lava89-contract-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const engine = join(cwd, 'web', 'src', 'engine');
  mkdirSync(engine, { recursive: true });
  writeFileSync(join(engine, 'protocol.ts'), `
    import type { Reply } from './reply.ts';
    export const PROTOCOL_VERSION = 1;
    export type FromEngine = Reply;
  `);
  writeFileSync(join(engine, 'reply.ts'), `export type Reply = { t: 'reply'; value: MissingType };`);

  const script = fileURLToPath(new URL('./engine-contract.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /unhandled type MissingType/);
});

test('sync records require content and accept its explicitly opaque value', async () => {
  const { validateReplies } = await import('./engine-contract.mjs');
  const record = { tag: 'fixture', at: 10, id: 'record' };
  const reply = record => ({ t: 'sync.result', req: 'fixture', status: 'ready', records: [record] });
  for (const content of [null, 1, { layout: ['fixture'] }]) {
    assert.doesNotThrow(() => validateReplies([reply({ ...record, content })]));
  }
  assert.throws(() => validateReplies([reply(record)]), /protocol shape mismatch/);
  assert.throws(() => validateReplies([reply({ ...record, at: '10', content: null })]), /protocol shape mismatch/);
});

test('emoji management and history remain part of exact protocol and mock coverage', async () => {
  const { validateReplies, actionKinds, mockActionKinds, sourceKinds, messageKinds, mockMessageKinds } = await import('./engine-contract.mjs');
  for (const kind of ['emoji.edit','emoji.retry']) {
    assert.ok(actionKinds.includes(kind)); assert.ok(mockActionKinds.includes(kind));
  }
  for (const kind of ['emoji.history','emoji.history.close']) {
    assert.ok(messageKinds.includes(kind)); assert.ok(mockMessageKinds.includes(kind));
  }
  assert.ok(sourceKinds.includes('emoji-list'));
  const history = {t:'emoji.history',req:'fixture',account:'fixture',pending:false,refreshedAt:20,
    picks:[{emoji:':Cat:',url:'https://fixture.invalid/cat.png',source:'30030:fixture:cats',n:1,at:10}]};
  const row = {kind:'emojiSet',key:'fixture',address:'30030:fixture:cats',title:'Cats',
    author:{pubkey:'fixture',npub:'fixture',name:'Fixture'},count:1,available:true,
    preview:[{code:'Cat',url:'https://fixture.invalid/cat.png'}]};
  const rows = row => ({t:'rows',sub:'emoji-list',rows:[row],atTop:true,atBottom:true});
  assert.doesNotThrow(() => validateReplies([history,rows(row)]));
  for (const invalid of [
    {...history,pending:'false'},
    {...history,picks:[{...history.picks[0],n:'1'}]},
    rows({...row,preview:[{code:'Cat',url:12}]}),
  ]) assert.throws(() => validateReplies([invalid]), /protocol shape mismatch/);
});

test('wallet deposit quote and sent payment use the additive protocol shape', async () => {
  const {validateReplies}=await import('./engine-contract.mjs');
  const state={account:'fixture',phase:'ready',setup:'configured',discovery:'complete',
    mints:[],activity:[],nutzapInfo:{phase:'ready',mints:[],relays:[]},operations:[]};
  const operation={id:'quote',type:'deposit',phase:'awaiting-payment',retryable:true,
    quote:{operation:'op',mint:'https://fixture.invalid',amount:100,invoice:'invoice',expiresAt:1000}};
  const reply=op=>({t:'wallet.state',req:'watch',state:{...state,operations:[op]}});
  assert.doesNotThrow(()=>validateReplies([reply(operation),reply({id:'send',type:'send',
    phase:'complete',retryable:false,paymentEvent:'event'})]));
  assert.throws(()=>validateReplies([reply({...operation,quote:{...operation.quote,expiresAt:'1000'}})]),/protocol shape mismatch/);
  assert.throws(()=>validateReplies([reply({...operation,quote:{...operation.quote,amount:'100'}})]),/protocol shape mismatch/);
});

test('native wallet withdrawal preview and paid fee are typed', async () => {
  const {validateReplies}=await import('./engine-contract.mjs');
  const state = {phase:'ready',setup:'configured',discovery:'complete',mints:[],activity:[],
    nutzapInfo:{phase:'ready',relays:[],mints:[]},operations:[]};
  const quote = {operation:'op',quoteId:'mint-quote',mint:'https://mint.example',invoice:'lnbc',
    amount:21,networkFee:5,mintFee:2,expiresAt:1000,invoiceExpiresAt:2000,description:null,affordable:true};
  const op = {id:'withdraw',type:'withdraw',phase:'complete',retryable:false,withdrawQuote:quote,fee:3};
  const reply = operation => ({t:'wallet.state',req:'watch',state:{...state,operations:[operation]}});
  assert.doesNotThrow(()=>validateReplies([reply(op),reply({...op,type:'withdraw-quote',phase:'pending'})]));
  assert.throws(()=>validateReplies([reply({...op,fee:'3'})]),/protocol shape mismatch/);
  assert.throws(()=>validateReplies([reply({...op,withdrawQuote:{...quote,mintFee:'2'}})]),/protocol shape mismatch/);
});

test('Lightning address lookup and quote bind the original provider shape', async () => {
  const {validateReplies}=await import('./engine-contract.mjs');
  const state={phase:'ready',setup:'configured',discovery:'complete',mints:[],activity:[],
    nutzapInfo:{phase:'ready',relays:[],mints:[]},operations:[]};
  const addr={input:'alice@example.com',domain:'example.com',callback:'https://example.com/cb',
    metadata:'[["text/plain","Fixture"]]',description:'Fixture',minMsat:10001,maxMsat:100000,
    commentAllowed:32,expiresAt:1000};
  const op={id:'address',type:'withdraw-address',phase:'complete',retryable:false,withdrawAddress:addr,addressDomain:'example.com'};
  const reply=operation=>({t:'wallet.state',req:'watch',state:{...state,operations:[operation]}});
  assert.doesNotThrow(()=>validateReplies([reply(op),reply({...op,type:'withdraw-address-quote',phase:'failed',error:'address-mismatch'})]));
  assert.throws(()=>validateReplies([reply({...op,withdrawAddress:{...addr,minMsat:'10001'}})]),/protocol shape mismatch/);
});

test('protocol 38 carries revision-bound follow pack members and account scope',async()=>{
  const {protocolVersion,sourceKinds,actionKinds,validateReplies}=await import('./engine-contract.mjs');
  assert.ok(protocolVersion>=38);
  assert.ok(sourceKinds.includes('follow-packs'));
  assert.ok(actionKinds.includes('follow.many'));
  const author={name:'',pubkey:'author',npub:'npub'};
  const person={kind:'person',key:'member',author:{...author,pubkey:'member',muted:true},
    about:'',followed:false,followsYou:false,self:false};
  const pack={kind:'followPack',key:'revision',address:'39089:author:d',naddr:null,author,
    title:'d',at:1,members:1,followed:0,sample:[person.author],limited:false};
  const validate=row=>validateReplies([{t:'rows',sub:'pack',rows:[row],atTop:true,atBottom:true}]);
  validate(pack);
  for(const account of ['reader',null])validate({...pack,membership:{account,people:[person]}});
  assert.throws(()=>validate({...pack,membership:{people:[person]}}),/protocol shape mismatch/);
});
