// Signed loopback events only. The disposable fixture secret lives inside this process.
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js';

function legacy(pubkey, text) {
  const actor = schnorr.keygen();
  try {
    const author = Buffer.from(actor.publicKey).toString('hex');
    const shared = secp256k1.getSharedSecret(
      actor.secretKey, Buffer.from('02' + pubkey, 'hex'),
    ).subarray(1, 33);
    const iv = randomBytes(16);
    const cipher = createCipheriv('aes-256-cbc', shared, iv);
    shared.fill(0);
    const content = cipher.update(text, 'utf8', 'base64') + cipher.final('base64') +
      '?iv=' + iv.toString('base64');
    const kind = 4, created_at = Math.floor(Date.now() / 1000) - 1;
    const tags = [['p', pubkey]];
    const digest = createHash('sha256').update(JSON.stringify([0, author, created_at, kind, tags, content])).digest();
    const sig = Buffer.from(schnorr.sign(digest, actor.secretKey)).toString('hex');
    return { pubkey: author, kind, created_at, tags, content, id: digest.toString('hex'), sig };
  } finally {
    actor.secretKey.fill(0);
  }
}

export async function nip17Cases({ make, fake, fixtures, check, before, evidence, wire }) {
  for (const mode of ['local', 'extension', 'bunker']) {
    const deploymentStart = wire.length;
    const client = await make(mode, true, true, true);
    const filters = () => wire.slice(deploymentStart).filter((frame) => frame.command === 'REQ');
    const kindRequests = () => new Set(filters().flatMap((frame) => frame.kinds.flat()).filter((kind) => kind === 4 || kind === 1059));
    const last = (all, sub) => all.findLast((m) => m.t === 'dm' && m.sub === sub)?.snapshot;
    const snapshot = async (sub) => last(await client.messages(), sub);
    const open = (sub, query = {}) => client.send({ t: 'dm.open', sub, query: { account: client.account, ...query } });
    const old = legacy(client.account, 'isolated old message');
    const prior = fake.published.length;
    const privateStart = fixtures.calls.length;
    const sent = await client.act({
      a: 'dm.send', as: client.account, draft: { recipients: [client.sender], text: 'isolated new outgoing' },
    });
    const published = fake.published.slice(prior).map((e) => e.kind);
    check(mode + ' sends exactly two wrapped copies', sent.ok && published.length === 2 &&
      published.every((kind) => kind === 1059));
    const priorFailure = fake.published.length;
    const noRoute = await client.act({
      a: 'dm.send', as: client.account, draft: { recipients: [old.pubkey], text: 'isolated no route' },
    });
    check(mode + ' missing inbox refuses without fallback', !noRoute.ok && priorFailure === fake.published.length);

    await open('badge', { unreadOnly: true });
    await client.until((all) => last(all, 'badge')?.unread === 2 && last(all, 'badge')?.phase === 'live');
    fake.add(old); // prove baseline live delivery by adding after normal views have settled
    if (before) await client.until((all) => last(all, 'badge')?.unread === 3);
    await open('normal');
    await client.until((all) => last(all, 'normal')?.phase === 'live' &&
      kindRequests().has(1059) && (!before || kindRequests().has(4)));
    const normalKinds = [...kindRequests()].sort((a, b) => a - b);
    const legacyRequests = () => filters().flatMap((frame) => frame.legacyUntil);
    check(mode + ' normal relay filters', normalKinds.includes(4) === before &&
      legacyRequests().every((cutoff) => cutoff === null));
    const normal = await snapshot('normal'), badge = await snapshot('badge');
    check(mode + ' normal unread and conversation membership', badge.unread === (before ? 3 : 2) &&
      normal.conversations.some((row) => row.last.id === old.id) === before &&
      !badge.conversations.length && !badge.messages.length);
    evidence[mode] = {
      published,
      normalKinds,
      normalConversationHasOldMessage: normal.conversations.some((row) => row.last.id === old.id),
      badgeUnread: badge.unread,
    };
    if (before) {
      const room = normal.conversations.find((row) => row.last.id === old.id).key;
      await open('old-normal', { conversation: room });
      await client.until((all) => last(all, 'old-normal')?.messages.some((m) => m.id === old.id));
      evidence[mode].normalOpensOldBody = true;
    } else {
      await client.send({ t: 'dm.open', sub: 'archive', visible: false,
        query: { account: client.account, archive: true } });
      await client.barrier();
      check(mode + ' hidden archive stays asleep', !(await snapshot('archive')) &&
        !fake.activeFilters().some((f) => f.kinds?.includes(4)));
      if (mode === 'bunker') fixtures.mode({ error: 'unsupported' });
      await client.send({ t: 'dm.visible', sub: 'archive', visible: true });
      if (mode === 'bunker') {
        await client.until((all) => last(all, 'archive')?.error === 'unsupported');
        check('bunker archive refusal leaves the current inbox and badge usable',
          (await snapshot('normal')).phase === 'live' && (await snapshot('badge')).unread === 2);
        fixtures.mode({});
        await open('archive', { archive: true });
      }
      await client.until((all) => last(all, 'archive')?.phase === 'live' &&
        last(all, 'archive')?.conversations.some((c) => c.last.id === old.id));
      const archive = await snapshot('archive');
      const room = archive.conversations[0].key;
      check(mode + ' archive list shows only the old conversation with zero unread',
        archive.conversations.length === 1 && archive.unread === 0 && archive.conversations[0].unread === 0);
      await open('old-body', { archive: true, conversation: room, limit: 1 });
      await client.until((all) => last(all, 'old-body')?.messages.some((m) => m.id === old.id));
      const history = await snapshot('old-body');
      check(mode + ' archive read returns only the requested body',
        history.conversations.length === 0 && history.messages.length === 1 &&
        history.messages[0].text === 'isolated old message' && !history.messages[0].unread);
      await open('old-normal', { conversation: room });
      await client.until((all) => last(all, 'old-normal')?.phase === 'live');
      check(mode + ' history stays out of normal views and counts after explicit archive read',
        !(await snapshot('old-normal')).messages.length && (await snapshot('badge')).unread === 2 &&
        !(await snapshot('normal')).conversations.some((c) => c.key === room));
      const seen = await client.act({ a: 'dm.seen', as: client.account, conversation: room });
      const reply = await client.act({ a: 'dm.send', as: client.account,
        draft: { recipients: [client.sender], replyTo: old.id, text: 'isolated prohibited reply' } });
      check(mode + ' cannot mark or reply to an old message', !seen.ok && reply.error?.code === 'rejected');
      await client.until(() => !fake.activeFilters().some((f) => f.kinds?.includes(4)));
      check(mode + ' finite legacy pages close after EOSE',
        legacyRequests().length >= 2 && legacyRequests().every(Number.isSafeInteger));
      await client.send({ t: 'dm.close', sub: 'archive' });
      await client.send({ t: 'dm.close', sub: 'old-body' });
      await client.barrier();
      fake.setReading(false);
      try {
        await open('cache-only', { archive: true, conversation: room });
        await client.until((all) => last(all, 'cache-only')?.messages.some((m) => m.id === old.id));
        check(mode + ' reopening can read retained ciphertext with relay replay disabled', true);
      } finally {
        fake.setReading(true);
      }
      evidence[mode].archiveOpensOldBody = true;
    }
    if (mode === 'bunker') evidence[mode].signerMethods = [...new Set(fixtures.calls.slice(privateStart).map((c) => c.method))];
    if (mode === 'extension') evidence[mode].signerOperations = [...new Set((await client.crypts()).map((m) => m.operation))];
    await client.close();
  }
}
