import { bech32 } from '@scure/base';
import { openWalletMenuAction } from '../web/scripts/wallet-menu-actions.mjs';
import { mountRealWallet } from './wallet-receive-ui.mjs';

const npub = key => bech32.encode('npub', bech32.toWords(Buffer.from(key, 'hex')));
const nprofile = key => bech32.encode('nprofile', bech32.toWords(Buffer.concat([Buffer.from([0,32]), Buffer.from(key, 'hex')])));
export async function walletPayUiScenarios({ client, mint, fixture, recipient, assert }) {
  const a = await client('local', fixture);
  const b = await client('local', recipient);
  const f = (c, n) => c.page.locator(`[data-f="wallet-${n}"]`);
  const wait = { timeout: 90000 };
  const balance = (c, n) => c.page.locator('.wtotal[data-unit="sat"] b')
    .filter({ hasText: new RegExp('^' + n + '$') }).waitFor(wait);
  try {
    const aUi = await mountRealWallet(a, a.pubkey);
    const bUi = await mountRealWallet(b, b.pubkey);
    await aUi.setup(mint.origin);
    await bUi.setup(mint.origin);
    await openWalletMenuAction(a.page, 'deposit', wait);
    await f(a, 'amount').fill('100');
    await f(a, 'get-invoice').click();
    await a.page.locator('.winvoice canvas').waitFor(wait);
    const invoice = await a.page.locator('.winvoice a').getAttribute('href');
    assert(invoice?.startsWith('lightning:ln') && invoice.length > 100, 'real BOLT11 invoice rendered');
    if (await f(a, 'check').isVisible())
      await f(a, 'check').click({ timeout: 3000 }).catch(() => {});
    // FakeWallet can settle via the bounded automatic poll before the click.
    await balance(a, 100);
    await a.page.locator('.wact-in').filter({ hasText: 'Lightning' }).waitFor(wait);
    assert(await f(a, 'get-invoice').count() === 0, 'deposit closes on committed balance');
    await f(a, 'send').click();
    await f(a, 'person').fill(nprofile(b.pubkey));
    await a.page.locator('.wperson-menu [role="option"]').first().click(wait);
    await f(a, 'clear-person').click();
    await f(a, 'person').fill(npub(b.pubkey));
    await a.page.locator('.wperson-menu [role="option"]').first().click(wait);
    await f(a, 'amount').fill('21');
    await f(a, 'message').fill('fixture payment');
    await f(a, 'send-submit').click();
    await balance(a, 79);
    await a.page.locator('.wpay').getByText(/Sent 21 sat to/).waitFor(wait);
    await a.page.locator('.wact-out').filter({ hasText: '−21 sat' }).waitFor(wait);
    assert(await f(a, 'amount').inputValue() === '', 'send form clears after commit');
    const state = (await a.all()).filter(m => m.t === 'wallet.state').at(-1).state;
    const sent = state.operations.find(o => o.type === 'send' && o.phase === 'complete');
    assert(!!sent?.paymentEvent, 'real Worker completed send');
    const history = state.activity.find(row => row.direction === 'out' && row.amount === 21);
    assert(history?.recipient === b.pubkey, 'private recipient history projected');
    await f(b, 'refresh').click();
    await f(b, 'receive').click();
    const row = b.page.locator(`[data-nutzap="${sent.paymentEvent}"]`);
    await row.locator('[data-f="wallet-redeem"]').click(wait);
    await balance(b, 21);
    await row.and(b.page.locator('[data-redeem-phase="redeemed"]')).waitFor(wait);
    assert(true, 'real browser fund -> send -> independent receiver redeems exact amount');
    await expiryScenarios(a, f, balance, assert, wait);
    await aUi.close();
    await bUi.close();
  } finally {
    await a.close();
    await b.close();
  }
}

// Actual signed BOLT11 from FakeWallet. Hold the quote status at the test fetch boundary
// and advance only the Worker's epoch clock, avoiding a real invoice-length sleep.
async function expiryScenarios(a, f, balance, assert, wait) {
  const control = async (quoteState = '', clockShift = 0) => {
    await a.page.evaluate(shift => {
      window.fixtureEpochNow ??= Date.now.bind(Date);
      Date.now = () => window.fixtureEpochNow() + shift;
    }, clockShift);
    await a.send({ t: 'fixture-control', quoteState, clockShift });
  };
  async function getQuote(n, newInvoice = false) {
    const start = (await a.all()).length;
    if (newInvoice) await f(a, 'new-invoice').click(wait);
    else await openWalletMenuAction(a.page, 'deposit', wait);
    await f(a, 'amount').fill(String(n));
    await f(a, 'get-invoice').click(wait);
    const ms = await a.until(all => all.slice(start).some(m => m.t === 'wallet.state'
      && m.state.operations.some(o => o.phase === 'awaiting-payment' && o.quote?.amount === n)), false, 90000);
    return ms.slice(start).filter(m => m.t === 'wallet.state').flatMap(m => m.state.operations)
      .find(o => o.phase === 'awaiting-payment' && o.quote?.amount === n).quote;
  }
  const shift = q => Math.max(1000, q.expiresAt - Date.now() + 2000);
  await control('UNPAID');
  const q = await getQuote(7);
  await control('UNPAID', shift(q));
  // Auto-check may settle before the button is clicked.
  if (await f(a, 'check').isVisible()) await f(a, 'check').click({ timeout: 3000 }).catch(() => {});
  await a.page.getByText('Nothing was charged.', { exact: true }).waitFor(wait);
  await a.page.locator('.wact').filter({ hasText: 'Invoice expired, nothing charged' }).waitFor(wait);
  await balance(a, 79);
  assert(!(await f(a, 'new-invoice').isDisabled()), 'expired UNPAID journal settled; no funds credited');
  // Reset the epoch before requesting a distinct, valid, new invoice.
  await control('UNPAID');
  const nextStart = (await a.all()).length;
  const next = await getQuote(9, true);
  assert(next.operation !== q.operation && next.invoice !== q.invoice, 'new invoice after terminal expiry');
  // FakeWallet has a 1–3 second payment delay. Wait for a real PAID answer while
  // withholding it at the Worker boundary, before moving the fixture clock past expiry.
  await a.until(ms => ms.slice(nextStart).some(m => m.t === 'fixture-stage' && m.stage === 'quote-actual-paid'), false, 20000);
  await control('PENDING', shift(next));
  if (await f(a, 'check').isVisible()) await f(a, 'check').click({ timeout: 3000 }).catch(() => {});
  await a.until(ms => ms.filter(m => m.t === 'wallet.state').at(-1)?.state.operations.some(o =>
    o.quote?.operation === next.operation && o.phase === 'interrupted' && o.retryable), false, 90000);
  await balance(a, 79);
  assert(await f(a, 'new-invoice').isDisabled(), 'expired PENDING journal retained');
  await control('', shift(next));
  // Wait for the current interrupted state (not an earlier one), then retry.
  const start = (await a.all()).length;
  await f(a, 'check').click({ timeout: 5000 }).catch(() => {});
  try { await a.page.locator('.wtotal[data-unit="sat"] b').filter({hasText:/^88$/}).waitFor({timeout:15000}); }
  catch (e) {
    console.log('late check states: ' + JSON.stringify((await a.all()).slice(start).filter(m => m.t === 'wallet.state').map(m =>
      ({phase:m.state.phase,error:m.state.error, balance:m.state.mints.map(x=>x.available),
        operations:m.state.operations.map(o=>({type:o.type,phase:o.phase,error:o.error,retryable:o.retryable}))}))));
    throw e;
  }
  assert(true, 'expired PAID quote issues original outputs and credits exactly once');
}
