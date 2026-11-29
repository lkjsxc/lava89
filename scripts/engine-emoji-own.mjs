// Protocol 21 acceptance in the real Worker harness, using its loopback relay and native signer.
function projected(messages, sub) {
  let rows = [];
  for (const message of messages.filter(message => message.sub === sub)) {
    if (message.t === 'rows') rows = [...message.rows];
    if (message.t !== 'patch') continue;
    for (const op of message.ops) {
      if (op.op === 'remove') rows = rows.filter(row => row.key !== op.key);
      if (op.op === 'update') {
        const at = rows.findIndex(row => row.key === op.row.key);
        if (at >= 0) rows[at] = op.row;
      }
      if (op.op === 'insert') {
        const at = op.before === null ? rows.length : rows.findIndex(row => row.key === op.before);
        rows.splice(at < 0 ? rows.length : at, 0, ...op.rows);
      }
    }
  }
  return rows;
}
export async function emojiOwn({page,send,wait,check,note,signer,lines,fake,act,custom,reaction}) {
  const messages = () => page.evaluate(() => window.messages);
  const sign = async (kind, created_at, content, tags) => {
    signer.stdin.write(JSON.stringify({pubkey:note.pubkey,kind,created_at,content,tags}) + '\n');
    return JSON.parse((await lines.next()).value);
  };
  const read = async (sub, code) => {
    await send({t:'open',sub,query:{source:'emoji-list',account:note.pubkey}});
    await send({t:'window',sub,anchor:'top',before:0,after:20});
    await wait(({sub,code}) => window.messages.some(message => message.sub === sub
      && (message.rows ?? message.ops?.flatMap(op => op.row ? [op.row] : op.rows ?? []) ?? [])
        .some(row => row.kind === 'emoji' && row.code === code)), {sub,code});
  };
  const direct = ['emoji','remote-cat','https://media.engine.test/remote.png'];
  const set = ['a',custom.address], extra = ['emoji','remote-extra','https://media.engine.test/remote.png?v=2'];
  const opaque = 'v2:opaque-ciphertext+do-not-normalize==';
  fake.add(await sign(30030,reaction.created_at-2,'',[['d','pack'],['title','Contract emoji pack'],['emoji',custom.code,custom.url]]));
  fake.add(await sign(10030,reaction.created_at-1,'old opaque payload',[direct,set,['x','retain unknown tag']]));
  await read('emoji-own-before','remote-cat');
  await wait(address => window.messages.some(message => message.sub === 'emoji-own-before'
    && (message.rows ?? message.ops?.flatMap(op => op.row ? [op.row] : op.rows ?? []) ?? [])
      .some(row => row.kind === 'emojiSet' && row.address === address && row.available)),custom.address);
  const before = projected(await messages(),'emoji-own-before');
  const pack = before.find(row => row.kind === 'emojiSet');
  check('emoji-list exposes a typed set summary and exact direct entry',
    pack?.address === custom.address && pack.author.pubkey === note.pubkey && pack.count === 1
      && pack.preview[0]?.url === custom.url && before.some(row => row.code === direct[1] && row.url === direct[2]));
  await send({t:'close',sub:'emoji-own-before'});
  // A different writer replaces the list after the view loaded; the edit must merge that version.
  const latest = await sign(10030,reaction.created_at,opaque,[direct,set,['x','retain unknown tag'],extra]);
  fake.add(latest);
  let failed;
  fake.setAcceptance(event => event.kind !== 10030);
  try {
    failed = await act({a:'emoji.edit',as:note.pubkey,change:{type:'emoji',...custom},on:true},true);
  } finally {
    fake.setAcceptance(() => true);
  }
  const pending = fake.published.filter(event => event.kind === 10030).at(-1);
  check('emoji.edit reports relay rejection with its retained signed list id',
    !failed.ok && typeof failed.id === 'string' && failed.id === pending?.id);
  const exactTag = ['emoji',custom.code,custom.url,custom.address];
  check('emoji.edit preserves the newer list content and unrelated tags',
    pending.content === opaque && pending.created_at > latest.created_at
      && latest.tags.every(tag => pending.tags.some(actual => JSON.stringify(actual) === JSON.stringify(tag)))
      && pending.tags.some(tag => JSON.stringify(tag) === JSON.stringify(exactTag)));
  const signsBeforeRetry = (await messages()).filter(message => message.t === 'sign').length;
  const retried = await act({a:'emoji.retry',as:note.pubkey,id:pending.id});
  check('emoji.retry resends the same signed event without another signer request',
    retried.ok && retried.id === pending.id && fake.stored.some(event => event.id === pending.id)
      && (await messages()).filter(message => message.t === 'sign').length === signsBeforeRetry);
  const removed = await act({a:'emoji.edit',as:note.pubkey,change:{type:'set',reference:custom.address},on:false},true);
  const replacement = fake.published.filter(event => event.kind === 10030).at(-1);
  check('emoji.edit removes only the selected set reference',
    removed.ok && replacement.content === opaque && replacement.id !== pending.id
      && !replacement.tags.some(tag => tag[0] === 'a' && tag[1] === custom.address)
      && [direct,extra,exactTag,['x','retain unknown tag']].every(tag =>
        replacement.tags.some(actual => JSON.stringify(actual) === JSON.stringify(tag))));
  await read('emoji-own-after',custom.code);
  const after = projected(await messages(),'emoji-own-after');
  check('emoji-list refresh keeps direct provenance after removing set membership',
    !after.some(row => row.kind === 'emojiSet') && after.some(row =>
      row.kind === 'emoji' && row.code === custom.code && row.url === custom.url
      && row.address === custom.address && row.source === '10030:' + note.pubkey + ':')
      && after.some(row => row.kind === 'emoji' && row.code === extra[1] && row.url === extra[2]));
  await send({t:'close',sub:'emoji-own-after'});
  const req = 'emoji-own-history';
  await send({t:'emoji.history',req,account:note.pubkey});
  await wait(req => window.messages.some(message => message.t === 'emoji.history' && message.req === req && !message.pending),req);
  const answers = (await messages()).filter(message => message.t === 'emoji.history' && message.req === req);
  const history = answers.at(-1), pick = history.picks.find(pick => pick.emoji === ':' + custom.code + ':');
  check('own history returns retained picks immediately and a bounded finite refresh',
    answers[0].pending && answers[0].picks.some(pick => pick.emoji === ':' + custom.code + ':')
      && !history.pending && history.account === note.pubkey && history.refreshedAt > 0
      && history.picks.length <= 48 && history.picks.reduce((sum,pick) => sum + pick.n,0) <= 500
      && history.picks.every(pick => pick.emoji !== '+' && pick.emoji !== '-'));
  check('own history keeps the exact reaction shortcode URL provenance and event time',
    pick?.url === custom.url && pick.address === custom.address && pick.source === custom.address
      && pick.n === 1 && pick.at === reaction.created_at * 1000);
  await send({t:'emoji.history.close',req});
  const cachedReq = 'emoji-own-history-cached';
  await send({t:'emoji.history',req:cachedReq,account:note.pubkey});
  await wait(req => window.messages.some(message => message.t === 'emoji.history' && message.req === req),cachedReq);
  const cached = (await messages()).find(message => message.t === 'emoji.history' && message.req === cachedReq);
  check('reopening own history reuses the fresh account cache',
    !cached.pending && cached.refreshedAt === history.refreshedAt && JSON.stringify(cached.picks) === JSON.stringify(history.picks));
  await send({t:'emoji.history.close',req:cachedReq});
}
