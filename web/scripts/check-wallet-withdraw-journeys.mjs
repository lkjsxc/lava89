import assert from 'node:assert/strict';

import { openWalletMenuAction } from './wallet-menu-actions.mjs';

export async function walletWithdrawJourneys({ open, geometry, shots, failures }) {
  const f = (p, n) => p.locator(`[data-f="wallet-withdraw${n ? '-' + n : ''}"]`);
  const word = (p, text) => p.locator('.walletv').getByText(text, { exact: true }).first();
  const commands = (p) =>
    p.evaluate(() => window.__posts.filter((m) => m.t === 'wallet.command').map((m) => m.command));
  async function run(name, width, theme, lang, flow) {
    const { ctx, page } = await open({ name }, width, theme, lang);
    const shot = async (label) => {
      const g = await page.evaluate(geometry);
      assert.ok(g.page <= 0 && g.view <= 0, label + ': overflow');
      assert.deepEqual(g.outside, [], label + ': outside tile');
      assert.ok(!/\{\w+\}|undefined|\[object/.test(g.text));
      if (lang === 'en') shots.push({ label, width, theme, png: await page.screenshot() });
    };
    try {
      await flow(page, shot);
    } catch (e) {
      failures.push(`withdraw ${name} ${width} ${theme}: ${e.message}`);
    } finally {
      await ctx.close();
    }
  }
  async function fill(p) {
    await openWalletMenuAction(p, 'withdraw');
    await f(p, 'invoice').fill('mock-invoice');
  }
  for (const [width, theme] of [
    [390, 'light'],
    [1440, 'light'],
    [390, 'dark'],
  ]) {
    await run('ready', width, theme, 'en', async (p, shot) => {
      await shot('actions');
      await openWalletMenuAction(p, 'withdraw');
      assert.ok(await f(p, 'submit').isDisabled());
      await shot('empty');
      await f(p, 'invoice').fill('mock-invoice');
      await word(p, 'Total (up to)').waitFor();
      await shot('fee summary');
      assert.equal((await commands(p)).length, 1);
      await f(p, 'submit').click();
      await word(p, 'Paying…').waitFor();
      await shot('paying');
      await word(p, 'Withdrew 21 sat. Fee 2 sat.').waitFor();
      assert.equal(await p.locator('.wwithdraw').count(), 0);
      assert.equal(await p.locator('.wact-out').filter({ hasText: 'Withdrawn' }).count(), 1);
      assert.deepEqual(
        (await commands(p)).map((c) => c.type),
        ['withdraw-quote', 'withdraw'],
      );
      await shot('withdrew');
    });
    for (const [name, label, copy] of [
      ['withdrawOver', 'over balance', 'More than your balance, including fees.'],
      ['withdrawExpired', 'quote expired', 'The fee quote expired.'],
      ['withdrawInvalid', 'invalid invoice', 'This is not a Lightning invoice.'],
      ['withdrawInvoiceExpired', 'invoice expired', 'This invoice has expired.'],
      ['withdrawNoAmount', 'no amount', 'This invoice has no amount. Create one with an amount.'],
      ['withdrawNetwork', 'other network', 'This invoice is for another network.'],
    ]) {
      await run(name, width, theme, 'en', async (p, shot) => {
        await fill(p);
        await word(p, copy).waitFor();
        assert.equal(await f(p, 'invoice').inputValue(), 'mock-invoice');
        if (name !== 'withdrawExpired') assert.ok(await f(p, 'submit').isDisabled());
        await shot(label);
        if (name === 'withdrawExpired') {
          await f(p, 'requote').click();
          await p.waitForFunction(
            () => window.__posts.filter((m) => m.command?.type === 'withdraw-quote').length === 2,
          );
        }
      });
    }
    for (const [name, label, copy] of [
      [
        'withdrawPending',
        'pending',
        'The payment is in progress at the mint. Your balance updates when it settles.',
      ],
      ['withdrawFail', 'failed', 'The payment failed. Nothing was spent.'],
    ]) {
      await run(name, width, theme, 'en', async (p, shot) => {
        await fill(p);
        await word(p, 'Total (up to)').waitFor();
        await f(p, 'submit').click();
        await word(p, copy).waitFor();
        assert.equal(await f(p, 'invoice').inputValue(), 'mock-invoice');
        await shot(label);
      });
    }
    await run('withdrawRecovery', width, theme, 'en', async (p, shot) => {
      await word(p, 'Finishing an interrupted withdrawal…').waitFor();
      await shot('recovery');
    });
  }
  await run('withdrawNoAmount', 390, 'light', 'ja', async (p, shot) => {
    await fill(p);
    await word(p, '金額のない請求書です。金額を指定して作り直してください。').waitFor();
    await shot('ja');
  });
}
