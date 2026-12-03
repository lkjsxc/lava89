// Independent readers verify a real CDK payment and reject signed malformed claims.
import { mountRealWallet } from './wallet-receive-ui.mjs';

export async function verifyNutzapList({ b, c, target, real, outsider, feeMint, relays, assert }) {
  const mutateProof = (tags, mutate) => {
    const tag = tags.find(t => t[0] === 'proof');
    const proof = JSON.parse(tag[1]);
    mutate(proof);
    tag[1] = JSON.stringify(proof);
  };
  const variants = [
    tags => { tags.find(t => t[0] === 'p')[1] = c.pubkey; },
    tags => { tags.find(t => t[0] === 'u')[1] = feeMint.origin; },
    tags => mutateProof(tags, proof => { proof.secret = '11'.repeat(32); }),
    tags => mutateProof(tags, proof => { proof.dleq.e = '01'.repeat(32); }),
  ];
  for (const [i, mutate] of variants.entries()) {
    const tags = structuredClone(real.tags);
    mutate(tags);
    const event = await outsider.call({ kind: 9321, pubkey: c.pubkey,
      created_at: Math.floor(Date.now() / 1000), tags, content: 'invalid fixture ' + i });
    for (const relay of relays) relay.add(event);
  }
  for (const [owner, label] of [[b, 'author'], [c, 'third reader']]) {
    const ui = await mountRealWallet(owner, owner.pubkey, target);
    try {
      await owner.page.locator('.zap-receipt[data-receipt="' + real.id + '"]').waitFor({ timeout: 90000 });
      const row = owner.page.locator('.zap-receipt[data-receipt="' + real.id + '"]');
      assert((await row.innerText()).includes('21 sats') &&
        (await row.innerText()).includes('ecash') && (await row.innerText()).includes('real note nutzap'),
        label + ': verified ecash receipt includes amount, method and comment');
      const req = 'nutzap-list-' + label;
      await owner.send({ t: 'zap.receipts', req, query: { target: { k: 'event', id: target.event }, limit: 32 } });
      const messages = await owner.until(ms => ms.some(m => m.t === 'zap.receipts' &&
        m.req === req && m.page.phase !== 'loading' && m.page.page?.total.sats === 21), false, 90000);
      const page = messages.filter(m => m.t === 'zap.receipts' && m.req === req).at(-1).page.page;
      assert(page.rows.length === 1 && page.rows[0].id === real.id && page.total.receipts === 1,
        label + ': signed invalid target, mint, lock and DLEQ do not inflate list or total');
      await owner.send({ t: 'open', sub: 'nutzap-list-note', query: { source: 'thread', id: target.event } });
      await owner.send({ t: 'hint', hint: { visibleSubs: ['nutzap-list-note'], pageHidden: false, idle: false, saveData: false } });
      await owner.until(ms => ms.some(m => m.t === 'rows' && m.sub === 'nutzap-list-note' &&
        m.rows.some(r => r.id === target.event && r.counts?.zaps === 21)), false, 90000);
      assert(true, label + ': note action count includes ecash');
      await owner.send({ t: 'close', sub: 'nutzap-list-note' });
      await owner.send({ t: 'zap.close', req });
    } finally {
      await ui.close();
    }
  }
}
