// Controlled projected rows and action responses for the packaged UI check.
export function commonFixture(nativeTransport) {
  return (options) => {
    const transport = nativeTransport(options);
    const owner = 'a'.repeat(64);
    const peer = 'b'.repeat(64);
    const author = { pubkey: owner, npub: '', name: 'Reader' };
    let receive;
    let list;
    let archive;
    const at = Date.now() - 3600000;
    const answer = () => {
      const last = {
        id: 'd'.repeat(64),
        conversation: 'c'.repeat(64),
        author: owner,
        participants: [owner, peer],
        at,
        text: 'See you tomorrow.',
        replyTo: null,
        subject: null,
        unread: false,
        legacy: archive,
      };
      receive({
        t: 'dm',
        sub: list,
        snapshot: {
          account: owner,
          people: [author, { pubkey: peer, npub: '', name: 'Mika' }],
          conversations: [
            {
              key: last.conversation,
              participants: last.participants,
              last,
              unread: archive ? 0 : 1,
            },
          ],
          messages: [],
          phase: 'live',
          more: false,
          undecryptable: 0,
        },
      });
    };
    // Real Home can be empty on a fresh local profile. Supply a note with a repost attribution
    // so both publication targets can be pressed without signing or contacting a relay.
    const noteId = '1'.repeat(64);
    const actId = '2'.repeat(64);
    const other = { pubkey: peer, name: 'Mika', npub: '' };
    const note = {
      kind: 'note',
      key: noteId,
      id: noteId,
      bech32: '',
      author: other,
      at,
      segments: [{ k: 'text', text: 'Meeting at ten.' }],
      media: [],
      quotes: [],
      reactions: [],
      counts: { reactions: 0, replies: 0, reposts: 1, zaps: 0, partial: false },
      mine: { reposted: false, bookmarked: false, own: false },
      repostedBy: {
        actors: [author],
        others: 0,
        at,
        acts: [
          {
            id: actId,
            type: 'repost',
            eventKind: 6,
            actor: author,
            counts: { reposts: 0, reactions: 0 },
            mine: { reposted: false, own: true },
            reactions: [],
          },
        ],
      },
    };
    const homes = new Set();
    window.commonFixture = { targets: [] };
    return {
      ...transport,
      listen(fn) {
        receive = fn;
        transport.listen((msg) => {
          if (msg.t === 'ready') window.commonFixture.engine = msg.engine;
          if (homes.has(msg.sub) && (msg.t === 'rows' || msg.t === 'patch')) {
            if (msg.t === 'rows') fn({ ...msg, rows: [note], atTop: true, atBottom: true });
            return;
          }
          fn(
            msg.t === 'accounts'
              ? { ...msg, accounts: [{ author, signer: 'local', unread: 0 }], active: owner }
              : msg,
          );
        });
      },
      post(msg, transfer) {
        if (msg.t === 'open' && msg.query.source === 'home') homes.add(msg.sub);
        if (msg.t === 'close') homes.delete(msg.sub);
        if (msg.t === 'act' && msg.action.a === 'publish') {
          window.commonFixture.targets.push(msg.action.what.id);
          queueMicrotask(() =>
            receive({ t: 'result', req: msg.req, ok: false, error: { code: 'signer-timeout' } }),
          );
          return;
        }
        if (
          msg.t === 'dm.open' &&
          !msg.query.unreadOnly &&
          !msg.query.conversation &&
          !msg.query.participants
        ) {
          list = msg.sub;
          archive = !!msg.query.archive;
          queueMicrotask(answer);
        } else if (msg.sub !== list || !list) transport.post(msg, transfer);
      },
    };
  };
}
