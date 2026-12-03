// Real Worker, disposable zero-fee and fee-charging CDK FakeWallet mints.
import { mountRealWallet } from './wallet-receive-ui.mjs';
import { restart } from './wallet-send-crashes.mjs';
import { verifyNutzapList } from './wallet-nutzap-list-scenarios.mjs';

export async function nutzapScenarios({ client, mint, feeMint, fixture, recipient, outsider, relays, routes, assert }) {
  const a = await client('local', fixture);
  const b = await client('local', recipient);
  const c = await client('local', outsider);
  const wait = { timeout: 90000 };
  const f = (owner, name) => owner.page.locator(`[data-f="wallet-${name}"]`);
  const state = async (owner, start, predicate) => {
    const match = m => m.t === 'wallet.state' && predicate(m.state);
    const ms = await owner.until(all => all.slice(start).some(match), false, 90000);
    return ms.slice(start).filter(match).at(-1).state;
  };
  const available = (s, url) => s.mints.find(m => m.url === url)?.available ?? 0;
  async function fund(owner, url, amount) {
    const start = (await owner.all()).length;
    await owner.send({ t: 'wallet.command', req: 'fund-' + start, account: owner.pubkey,
      command: { type: 'deposit', mint: url, amount } });
    const q = await state(owner, start, s => s.operations.some(o => o.phase === 'awaiting-payment'));
    const quote = q.operations.find(o => o.phase === 'awaiting-payment').quote;
    await owner.send({ t: 'wallet.command', req: 'check-' + start, account: owner.pubkey,
      command: { type: 'check', operation: quote.operation } });
    await state(owner, start, s => available(s, url) === amount &&
      s.operations.some(o => o.type === 'deposit' && o.phase === 'complete'));
  }
  async function makeNote(signer, content) {
    const note = await signer.call({ kind: 1, pubkey: signer.first.pubkey,
      created_at: Math.floor(Date.now() / 1000) - 2, tags: [], content });
    for (const relay of relays) relay.add(note);
    return { event: note.id, author: { pubkey: note.pubkey, npub: '', name: content } };
  }
  async function noEcash(note, label) {
    const start = (await a.all()).length;
    const ui = await mountRealWallet(a, a.pubkey, note);
    const s = await state(a, start, s => s.operations.some(o =>
      o.phase === 'complete' && o.nutzapQuote?.recipient === note.author.pubkey));
    const q = s.operations.find(o => o.nutzapQuote?.recipient === note.author.pubkey).nutzapQuote;
    assert(q.balance === 0 && q.maxAmount === 0, label + ': Worker eligibility zero');
    assert(!(await a.page.locator('.zap-method').isVisible()), label + ': no method control');
    assert(/^Zap [\d,]+ sats$/.test(await a.page.locator('.zap-form button[type=submit]').innerText()),
      label + ': Lightning primary unchanged');
    await ui.close();
  }
  try {
    const keysets = await (await fetch(feeMint.origin + '/v1/keysets')).json();
    assert(keysets.keysets.some(k => k.active && k.unit === 'sat' && k.input_fee_ppk > 0),
      'actual fee-only CDK mint');
    const aUi = await mountRealWallet(a, a.pubkey);
    let bUi = await mountRealWallet(b, b.pubkey);
    await aUi.setup([mint.origin, feeMint.origin]);
    await bUi.setup(mint.origin);
    await fund(a, mint.origin, 100);
    await fund(a, feeMint.origin, 100);
    await aUi.close();
    const target = await makeNote(recipient, 'Fixture recipient');
    const missing = await makeNote(outsider, 'Fixture outsider');
    const start = (await a.all()).length;
    const zap = await mountRealWallet(a, a.pubkey, target);
    await a.page.locator('.zap-method').waitFor(wait);
    assert(await a.page.locator('.zap-method button').first().getAttribute('aria-pressed') === 'true',
      'real note defaults to Ecash');
    const eligibility = await state(a, start, s => s.operations.some(o => o.nutzapQuote?.balance === 100));
    assert(eligibility.operations.some(o => o.nutzapQuote?.maxAmount === 100),
      'only common verified zero-fee balance eligible');
    await a.page.getByRole('button', { name: '21 sats', exact: true }).click();
    await a.page.locator('.zap-form input[type=text]').fill('real note nutzap');
    await a.page.getByRole('button', { name: 'Zap 21 sats with ecash' }).click();
    await a.page.getByText('Zapped 21 sats with ecash', { exact: true }).waitFor(wait);
    const paid = await state(a, start, s => s.operations.some(o => o.type === 'send' && o.phase === 'complete'));
    const send = paid.operations.find(o => o.type === 'send' && o.phase === 'complete');
    assert(send.sendTarget?.event === target.event && send.sendTarget?.recipient === b.pubkey &&
      send.sendTarget?.amount === 21, 'completed send tied to note');
    assert(available(paid, mint.origin) === 79 && available(paid, feeMint.origin) === 100,
      'only eligible mint debited 21 sats');
    assert(paid.activity.some(row => row.direction === 'out' && row.amount === 21 && row.recipient === b.pubkey),
      'private outgoing history contains recipient');
    for (const relay of relays) {
      const events = relay.published.filter(e => e.kind === 9321 && e.pubkey === a.pubkey);
      const event = events.find(e => e.id === send.paymentEvent);
      assert(events.length === 1 && event?.tags.some(t => t[0] === 'e' && t[1] === target.event) &&
        event.tags.some(t => t[0] === 'p' && t[1] === b.pubkey) &&
        event.tags.some(t => t[0] === 'u' && t[1] === mint.origin) && event.content === 'real note nutzap',
        'relay received one exact note-targeted 9321');
    }
    await a.page.locator('.zap-receipt[data-receipt="' + send.paymentEvent + '"]').waitFor(wait);
    assert(await a.page.locator('.zap-receipts li').count() === 1, 'sender shows one fresh ecash row');
    await zap.close();
    await bUi.close();
    await verifyNutzapList({ b, c, target, real: relays[0].published.find(e => e.id === send.paymentEvent),
      outsider, feeMint, relays, assert });
    bUi = await mountRealWallet(b, b.pubkey);
    await f(b, 'refresh').click();
    await f(b, 'receive').click();
    const row = b.page.locator(`[data-nutzap="${send.paymentEvent}"]`);
    await row.locator('[data-f="wallet-redeem"]').click(wait);
    await row.and(b.page.locator('[data-redeem-phase="redeemed"]')).waitFor(wait);
    await b.page.locator('.wtotal[data-unit="sat"] b').filter({ hasText: /^21$/ }).waitFor(wait);
    assert(true, 'independent real author redeemed exact 21 sats');
    const recoveryNote = await makeNote(recipient, 'Fixture recovery note');
    const interrupted = await mountRealWallet(a, a.pubkey, recoveryNote);
    await a.page.locator('.zap-method').waitFor(wait);
    await a.page.locator('.zap-amount').fill('5');
    await a.send({ t: 'fixture-control', stage: 'before-payment' });
    await a.page.getByRole('button', { name: 'Zap 5 sats with ecash' }).click();
    await a.until(ms => ms.some(m => m.t === 'fixture-stage' && m.stage === 'before-payment'), false, 90000);
    await interrupted.close();
    await restart(a, fixture, routes, false);
    const reopened = await mountRealWallet(a, a.pubkey, recoveryNote);
    const recovered = await state(a, 0, s => s.operations.some(o =>
      o.type === 'send' && o.phase === 'complete' && o.sendTarget?.event === recoveryNote.event));
    await a.page.getByText('Zapped 5 sats with ecash', { exact: true }).waitFor(wait);
    assert((await a.all()).some(m => m.t === 'wallet.state' && m.state.operations.some(o =>
      o.journal && o.sendTarget?.event === recoveryNote.event)), 'reopened zap observes its durable recovery');
    assert(available(recovered, mint.origin) === 74, 'recovered note send debits once');
    for (const relay of relays) {
      assert(relay.published.filter(e => e.kind === 9321 && e.pubkey === a.pubkey &&
        e.tags.some(t => t[0] === 'e' && t[1] === recoveryNote.event)).length === 1,
        'recovered note payment published once per relay');
    }
    await reopened.close();
    await noEcash(missing, 'author without 10019');
    const cUi = await mountRealWallet(c, c.pubkey);
    await cUi.setup(feeMint.origin);
    await noEcash(missing, 'author with only fee mint');
    await bUi.close();
    await cUi.close();
  } finally {
    await a.close();
    await b.close();
    await c.close();
  }
}
