// Production Worker with real mint fee reserve, another disposable mint's signed invoices, and crash injection.
import { openWalletMenuAction } from '../web/scripts/wallet-menu-actions.mjs';
import { mountRealWallet } from './wallet-receive-ui.mjs';
import { restart } from './wallet-send-crashes.mjs';

export async function withdrawScenarios({ client, mint, feeMint, fixture, routes, relays, assert }) {
  const a = await client('local', fixture);
  const f = n => a.page.locator(`[data-f="wallet-${n}"]`);
  const wait = { timeout: 90000 };
  const last = async () => (await a.all()).filter(m => m.t === 'wallet.state').at(-1)?.state;
  const balance = async n => a.page.locator('.wtotal[data-unit="sat"] b').filter({ hasText: new RegExp('^' + n + '$') }).waitFor(wait);
  const command = (req, cmd) => a.send({ t: 'wallet.command', req, account: a.pubkey, command: cmd });
  async function state(predicate) {
    const all = await a.until(ms => ms.some(m => m.t === 'wallet.state' && predicate(m.state)), false, 90000);
    return all.filter(m => m.t === 'wallet.state' && predicate(m.state)).at(-1).state;
  }
  const terminal = req => state(s => s.operations.some(o => o.type === 'withdraw' && (!req || o.id === req) && ['complete','failed','interrupted','pending'].includes(o.phase)));
  async function invoice(amount, description = 'Withdrawal fixture') {
    const r = await fetch(feeMint.origin + '/v1/mint/quote/bolt11', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount, unit:'sat', description }),
    });
    if (!r.ok) throw Error('fixture invoice creation failed');
    const q = await r.json();
    assert(q.request?.startsWith('lnbc'), 'signed mainnet-format disposable invoice');
    return q.request;
  }
  async function preview(encoded, id) {
    await command(id, { type:'withdraw-quote', invoice:encoded });
    const result = await state(s => s.operations.some(o => o.id === id && ['complete','failed'].includes(o.phase)));
    const op = result.operations[0];
    assert(op.phase === 'complete' && op.withdrawQuote?.networkFee === 5, 'fee reserve preview (' + op.error + ')');
    assert(op.withdrawQuote.mintFee > 0, 'nonzero NUT-02 input fee');
    return op.withdrawQuote;
  }
  const available = s => s.mints.find(m => m.url === mint.origin)?.available;
  const authored = kind => relays.map(r => r.published.filter(e => e.pubkey === a.pubkey && e.kind === kind));
  try {
    const ui = await mountRealWallet(a, a.pubkey);
    await ui.setup(mint.origin);
    await openWalletMenuAction(a.page, 'deposit', wait);
    await f('amount').fill('200');
    await f('get-invoice').click();
    await a.page.locator('.winvoice canvas').waitFor(wait);
    await balance(200);
    await openWalletMenuAction(a.page, 'withdraw', wait);
    const encoded = await invoice(21);
    await f('withdraw-invoice').fill(encoded);
    await f('withdraw-submit').filter({ hasText: 'Withdraw 21 sat' }).waitFor(wait);
    await a.page.getByText('Network fee (up to)', { exact: true }).waitFor(wait);
    const before = (await last()).operations[0].withdrawQuote;
    assert(before.networkFee === 5 && before.mintFee > 0, 'real fee summary');
    await f('withdraw-submit').click();
    const paid = await terminal();
    const op = paid.operations[0];
    assert(op.phase === 'complete', 'real melt paid (' + op.error + ')');
    assert(op.fee < before.networkFee + before.mintFee, 'unused fee refunded');
    let expected = 200 - 21 - op.fee;
    await balance(expected);
    await a.page.getByText(/Withdrew 21 sat/).waitFor(wait);
    await a.page.locator('.wact-out').filter({ hasText: 'Withdrawn' }).waitFor(wait);
    assert(paid.activity.some(r => r.direction === 'out' && r.method === 'lightning' && r.fee === op.fee), 'private fee history');
    await ui.close();
    await a.send({ t:'wallet.watch', req:'watch', account:a.pubkey });
    await a.until(ms => ms.some(m => m.t === 'wallet.state' && m.req === 'watch' && m.state.phase === 'ready' && available(m.state) === expected), false, 90000);
    // After journal commit, before transport, no request was dispatched. Recovery must unreserve.
    for (const stage of ['before-melt', 'after-melt-request', 'after-melt-response']) {
      const q = await preview(await invoice(7), 'quote-' + stage);
      await a.send({ t:'fixture-control', stage });
      await command('pay-' + stage, { type:'withdraw', operation:q.operation });
      await a.until(ms => ms.some(m => m.t === 'fixture-stage' && m.stage === stage), false, 90000);
      if (stage === 'after-melt-request') {
        // Observe the real mint has accepted the request while the Worker cannot receive a response.
        for (let i = 0; i < 80; i++) {
          const v = await (await fetch(mint.origin + '/v1/melt/quote/bolt11/' + q.quoteId)).json();
          if (v.state === 'PAID') break;
          if (i === 79) throw Error('mint did not accept interrupted request');
          await new Promise(ok => setTimeout(ok, 100));
        }
      }
      await restart(a, fixture, routes);
      const recovered = await terminal();
      const o = recovered.operations[0];
      if (stage === 'before-melt') {
        assert(o.phase === 'failed' && o.error === 'payment-failed' && available(recovered) === expected, 'undispatched journal releases UNSPENT inputs');
      } else {
        assert(o.phase === 'complete', 'paid recovery ' + stage + ' (' + o.error + ')');
        expected -= q.amount + o.fee;
        assert(available(recovered) === expected, 'exact recovered change ' + stage);
      }
      assert(!(await a.all()).some(m => m.t === 'fixture-stage' && m.stage === 'melt-dispatched'), 'no duplicate melt ' + stage);
    }
    const bad = await invoice(5, JSON.stringify({pay_invoice_state:'UNPAID',check_payment_state:'UNPAID',pay_err:false,check_err:false}));
    const failed = await preview(bad, 'quote-failure');
    await command('pay-failure', {type:'withdraw',operation:failed.operation});
    const failedState = await terminal('pay-failure');
    assert(failedState.operations[0].phase === 'failed' && available(failedState) === expected, 'failed payment returns inputs');
    const q = await preview(await invoice(5), 'quote-expire');
    await a.send({ t:'fixture-control', clockShift: q.expiresAt-Date.now()+5000 });
    await command('pay-expired', {type:'withdraw',operation:q.operation});
    const expired = await terminal('pay-expired');
    assert(expired.operations[0].error === 'quote-expired' && available(expired) === expected, 'expired quote refuses without debit');
    await a.send({t:'fixture-control'});
    const fresh = await preview(q.invoice,'quote-renew');
    assert(fresh.operation !== q.operation && fresh.quoteId !== q.quoteId,'new fee quote after expiry');
    assert(authored(5).every(es => es.length === 3), 'exactly three melt rollovers per relay');
    assert(authored(7376).every(es => es.length === 4), 'exactly one history per successful withdrawal');
  } finally {
    await a.close();
  }
}
