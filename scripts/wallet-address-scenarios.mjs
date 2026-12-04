import { openWalletMenuAction } from '../web/scripts/wallet-menu-actions.mjs';
import { mountRealWallet } from './wallet-receive-ui.mjs';
import { fixtureHost } from './wallet-address-server.mjs';

export async function addressScenarios({ client, mint, fixture, assert, address }) {
  const a = await client('local', fixture);
  const f = n => a.page.locator(`[data-f="wallet-${n}"]`);
  const wait = { timeout: 90000 };
  const word = text => a.page.locator('.walletv').getByText(text, {exact:true}).first();
  const last = async () => (await a.all()).filter(m => m.t === 'wallet.state').at(-1)?.state;
  const balance = async n => a.page.locator('.wtotal[data-unit="sat"] b').filter({hasText: new RegExp('^'+n+'$')}).waitFor(wait);
  const countMelt = async () => (await a.all()).filter(m => m.t === 'fixture-stage' && m.stage === 'melt-dispatched').length;
  const addressField = f('withdraw-invoice');
  const set = async name => addressField.fill(name+'@'+fixtureHost);
  const getInvoice = async () => f('withdraw-get-invoice').click();
  const provider = async name => {
    await set(name);
    await f('withdraw-amount').waitFor(wait);
    await word('11 sat to 100 sat').waitFor(wait);
  };
  try {
    const ui = await mountRealWallet(a,a.pubkey);
    await ui.setup(mint.origin);
    await openWalletMenuAction(a.page, 'deposit', wait);
    await f('amount').fill('200');
    await f('get-invoice').click();
    await a.page.locator('.winvoice canvas').waitFor(wait);
    await balance(200);
    await openWalletMenuAction(a.page, 'withdraw', wait);
    await set('missing');
    await word('No Lightning address found at '+fixtureHost+'.').waitFor(wait);
    await set('offline');
    await word(fixtureHost+' did not answer.').waitFor(wait);
    for (const name of ['wrong-amount','wrong-hash']) {
      await provider(name);
      await f('withdraw-amount').fill('10');
      await word('This address accepts 11 sat to 100 sat.').waitFor(wait);
      assert(await f('withdraw-get-invoice').isDisabled(), 'refuse fractional-msat boundary below minimum');
      await f('withdraw-amount').fill('21');
      await f('withdraw-comment').fill('test & comment');
      await getInvoice();
      await word('The address sent an invoice that does not match. Nothing was paid.').waitFor(wait);
      assert(await addressField.inputValue() === name+'@'+fixtureHost, 'keep address on mismatch');
      assert(await f('withdraw-amount').inputValue() === '21' && await f('withdraw-comment').inputValue() === 'test & comment', 'keep amount and comment');
      assert(await f('withdraw-submit').count() === 0 && await countMelt() === 0, 'no melt for '+name);
      await balance(200);
    }
    await provider('owner');
    assert(await f('withdraw-comment').getAttribute('maxlength') === '32', 'provider comment limit');
    await f('withdraw-amount').fill('21');
    await f('withdraw-comment').fill('test & comment');
    await getInvoice();
    await f('withdraw-submit').filter({hasText:'Withdraw 21 sat'}).waitFor(wait);
    assert(await addressField.inputValue() === 'owner@'+fixtureHost, 'address stays through quote');
    assert(address.calls.filter(c=>c.path === '/callback').length===3, 'one callback per explicit action');
    assert(address.calls.filter(c=>c.path === '/callback').every(c=>c.amount==='21000' && c.comment==='test & comment'), 'exact msat and escaped comment');
    assert(await countMelt() === 0, 'invoice and quote do not authorize payment');
    const before = (await last()).operations[0].withdrawQuote;
    assert(before.amount === 21 && before.networkFee===5 && before.mintFee>0,'existing fee preview');
    await f('withdraw-submit').click();
    await a.page.getByText(/Withdrew 21 sat/).waitFor(wait);
    const paid = (await last()).operations[0];
    assert(paid.phase==='complete' && paid.fee < before.networkFee + before.mintFee,'real melt paid and change returned');
    await balance(200 - 21 - paid.fee);
    await a.page.locator('.wact-out').filter({hasText:'Withdrawn'}).waitFor(wait);
    assert(await countMelt() === 1, 'exactly one melt dispatched');
    assert((await last()).activity.some(r=>r.method==='lightning' && r.direction==='out' && r.amount===21 && r.fee===paid.fee),'real outgoing fee history');
    await ui.close();
  } finally {
    await a.close();
  }
}
