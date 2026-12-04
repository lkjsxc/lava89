import assert from 'node:assert/strict';

import { openWalletMenuAction } from './wallet-menu-actions.mjs';

export async function walletAddressJourneys({ open, geometry, shots, failures }) {
  const f = (p, n) => p.locator(`[data-f="wallet-withdraw${n ? '-' + n : ''}"]`);
  const word = (p, text) => p.locator('.walletv').getByText(text, { exact: true }).first();
  const commands = (p) =>
    p.evaluate(() => window.__posts.filter((m) => m.t === 'wallet.command').map((m) => m.command));
  const input = async (p, value) => f(p, 'invoice').fill(value);
  const enter = async (p, value) => {
    await input(p, value);
    await f(p, 'amount').waitFor();
  };
  async function run(width, theme, lang, flow) {
    const { ctx, page } = await open({ name: 'ready' }, width, theme, lang);
    const shot = async (label) => {
      const g = await page.evaluate(geometry);
      assert.ok(g.page <= 0 && g.view <= 0, label + ': overflow');
      assert.deepEqual(g.outside, [], label + ': outside tile');
      assert.ok(!/\{\w+\}|undefined|\[object/.test(g.text));
      if (lang === 'en') shots.push({ label, width, theme, png: await page.screenshot() });
    };
    try {
      await openWalletMenuAction(page, 'withdraw');
      await flow(page, shot);
    } catch (e) {
      failures.push(`address ${width} ${theme} ${lang}: ${e.message}`);
    } finally {
      await ctx.close();
    }
  }
  for (const [width, theme] of [
    [390, 'light'],
    [1440, 'light'],
    [390, 'dark'],
  ]) {
    await run(width, theme, 'en', async (p, shot) => {
      await word(p, 'Lightning invoice or address').waitFor();
      await shot('empty');
      await enter(p, 'name@walletofsatoshi.com');
      await word(p, '11 sat to 1,000 sat').waitFor();
      assert.equal(await f(p, 'comment').getAttribute('maxlength'), '32');
      assert.ok(
        await f(p, 'comment').evaluate((el) => {
          const field = el.closest('.wfield');
          return (
            !!field && el.getBoundingClientRect().right <= field.getBoundingClientRect().right + 0.5
          );
        }),
        'comment input stays within field',
      );
      assert.equal(
        await f(p, 'amount').evaluate((el) => getComputedStyle(el).appearance),
        'textfield',
      );
      assert.ok(await f(p, 'get-invoice').isDisabled());
      await f(p, 'amount').fill('10');
      await word(p, 'This address accepts 11 sat to 1,000 sat.').waitFor();
      await shot('range error');
      assert.ok(await f(p, 'get-invoice').isDisabled());
      await f(p, 'amount').fill('21');
      await f(p, 'comment').fill('My Lightning wallet');
      await shot('address and amount');
      await f(p, 'get-invoice').click();
      await word(p, 'Total (up to)').waitFor();
      assert.equal(await f(p, 'invoice').inputValue(), 'name@walletofsatoshi.com');
      await f(p, 'submit').scrollIntoViewIfNeeded();
      await shot('invoice summary');
      assert.deepEqual(
        (await commands(p)).map((c) => c.type),
        ['withdraw-address', 'withdraw-address-quote'],
      );
      await f(p, 'submit').click();
      await word(p, 'Withdrew 21 sat. Fee 2 sat.').waitFor();
      assert.equal(await p.locator('.wact-out').filter({ hasText: 'Withdrawn' }).count(), 1);
      assert.equal((await commands(p)).at(-1).type, 'withdraw');
    });
    for (const [name, label, error] of [
      ['missing', 'not found', 'No Lightning address found at example.com.'],
      ['offline', 'unanswered', 'example.com did not answer.'],
      [
        'mismatch',
        'mismatch',
        'The address sent an invoice that does not match. Nothing was paid.',
      ],
    ]) {
      await run(width, theme, 'en', async (p, shot) => {
        await input(p, name + '@example.com');
        if (name === 'mismatch') {
          await f(p, 'amount').waitFor();
          await f(p, 'amount').fill('21');
          await f(p, 'comment').fill('Keep me');
          await f(p, 'get-invoice').click();
        }
        await word(p, error).waitFor();
        assert.equal(await f(p, 'invoice').inputValue(), name + '@example.com');
        assert.equal(await f(p, 'submit').count(), 0);
        assert.ok(!(await commands(p)).some((c) => c.type === 'withdraw'));
        if (name === 'mismatch') {
          assert.equal(await f(p, 'amount').inputValue(), '21');
          assert.equal(await f(p, 'comment').inputValue(), 'Keep me');
        }
        await shot(label);
      });
    }
  }
  await run(390, 'light', 'ja', async (p) => {
    await word(p, 'Lightning の請求書またはアドレス').waitFor();
    await enter(p, 'mismatch@example.com');
    await f(p, 'amount').fill('21');
    await f(p, 'get-invoice').click();
    await word(p, 'アドレスから一致しない請求書が届きました。支払いはしていません。').waitFor();
  });
}
