// Drive mock journeys through the UI, asserting exact dispatches and preserving inputs on refusal.
import assert from 'node:assert/strict';

import { openWalletMenuAction } from './wallet-menu-actions.mjs';

export async function walletPayJourneys({ open, geometry, shots, failures }) {
  const f = (p, n) => p.locator(`[data-f="wallet-${n}"]`);
  const commands = (p) =>
    p.evaluate(() => window.__posts.filter((m) => m.t === 'wallet.command').map((m) => m.command));
  const text = (p, pattern) => p.locator('.walletv').getByText(pattern).first();
  const choose = async (p) => {
    await f(p, 'person').fill('aoi');
    await p.locator('.wperson-menu [role="option"]').first().click();
  };
  async function run(name, width, theme, lang, flow) {
    const { ctx, page } = await open({ name }, width, theme, lang);
    const capture = async (label) => {
      const g = await page.evaluate(geometry);
      assert.ok(g.page <= 0 && g.view <= 0, `${label}: overflow ${g.page}/${g.view}`);
      assert.deepEqual(g.outside, [], `${label}: outside tile`);
      assert.ok(!/\{\w+\}|undefined|\[object/.test(g.text));
      if (lang === 'en')
        shots.push({ label, width, theme, png: await page.screenshot({ type: 'png' }) });
    };
    try {
      await flow(page, capture);
    } catch (e) {
      failures.push(`pay ${name} ${width} ${theme} ${lang}: ${e.message}`);
    } finally {
      await ctx.close();
    }
  }
  async function deposit(p, shot) {
    await shot('actions');
    await openWalletMenuAction(p, 'deposit');
    await shot('add-funds-form');
    assert.ok(await f(p, 'get-invoice').isDisabled());
    await f(p, 'amount').fill('0');
    assert.ok(await f(p, 'get-invoice').isDisabled());
    await f(p, 'amount').fill('100');
    await f(p, 'get-invoice').click();
    await p.locator('.winvoice canvas').waitFor();
    await p.waitForFunction(() => document.querySelector('.winvoice canvas')?.width === 480);
    assert.equal(await p.locator('.winvoice a').getAttribute('href'), 'lightning:mock-invoice');
    await shot('deposit-qr');
    await f(p, 'check').click();
    await text(p, /Adding 100 sat|100 sat をウォレットに追加/).waitFor();
    await shot('deposit-adding');
    await p.locator('.wtotal b').filter({ hasText: '1,380' }).waitFor();
    assert.equal(await f(p, 'get-invoice').count(), 0);
    await p
      .locator('.wact-in')
      .filter({ hasText: /Lightning|ライトニング/ })
      .waitFor();
    assert.deepEqual(
      (await commands(p)).map((c) => c.type),
      ['deposit', 'check'],
    );
    assert.deepEqual((await commands(p))[0], {
      type: 'deposit',
      mint: 'https://mint.example',
      amount: 100,
    });
    await shot('deposit-complete');
  }
  async function sending(p, shot, refused = false) {
    await f(p, 'send').click();
    await shot(refused ? 'send-refusal-form' : 'send-empty');
    assert.ok(await f(p, 'send-submit').isDisabled());
    await choose(p);
    await f(p, 'amount').fill('21');
    await f(p, 'message').fill('fixture payment');
    await shot('send-person');
    await f(p, 'amount').fill('1281');
    assert.ok(await f(p, 'send-submit').isDisabled());
    await shot('send-over-balance');
    await f(p, 'amount').fill('21');
    await f(p, 'send-submit').click();
    await text(p, /Sending…|送信中…/).waitFor();
    await shot('sending');
    if (refused) {
      await text(p, /can't receive ecash|エキャッシュを受け取れません/).waitFor();
      assert.equal(await f(p, 'amount').inputValue(), '21');
      assert.equal(await f(p, 'message').inputValue(), 'fixture payment');
      await shot('send-no-common-mint');
    } else {
      await text(p, /Sent 21 sat to|21 sat を送りました/).waitFor();
      await p.locator('.wtotal b').filter({ hasText: '1,259' }).waitFor();
      assert.equal(await f(p, 'amount').inputValue(), '');
      assert.equal(await f(p, 'message').inputValue(), '');
      await p.locator('.wact-out').filter({ hasText: '−21 sat' }).waitFor();
      await shot('sent');
    }
    const cmds = await commands(p);
    assert.equal(cmds.length, 1);
    assert.equal(cmds[0].type, 'send');
    assert.equal(cmds[0].amount, 21);
    assert.equal(cmds[0].comment, 'fixture payment');
    assert.equal(cmds[0].unit, 'sat');
    assert.match(cmds[0].recipient, /^[a-f0-9]{64}$/);
  }
  for (const [width, theme] of [
    [390, 'light'],
    [1440, 'light'],
    [390, 'dark'],
  ]) {
    await run('ready', width, theme, 'en', deposit);
    await run('ready', width, theme, 'en', (p, shot) => sending(p, shot));
    await run('sendNoCommon', width, theme, 'en', (p, shot) => sending(p, shot, true));
    await run('depositExpired', width, theme, 'en', async (p, shot) => {
      await text(p, /Nothing was charged/).waitFor();
      await shot('deposit-expired');
      await f(p, 'new-invoice').click();
      await f(p, 'get-invoice').waitFor();
      assert.equal((await commands(p)).length, 0);
    });
    await run('depositInterrupted', width, theme, 'en', async (p, shot) => {
      await text(p, /Finishing an interrupted deposit/).waitFor();
      await shot('deposit-recovery');
    });
    await run('sendInterrupted', width, theme, 'en', async (p, shot) => {
      await text(p, /Finishing an interrupted send/).waitFor();
      await shot('send-recovery');
    });
  }
  await run('ready', 390, 'light', 'ja', deposit);
  await run('sendNoCommon', 390, 'light', 'ja', (p, shot) => sending(p, shot, true));
  for (const [name, pattern] of [
    ['sendInsufficient', /Not enough balance/],
    ['sendFeeLimit', /This mint charges a fee/],
  ]) {
    await run(name, 390, 'light', 'en', async (p) => {
      await f(p, 'send').click();
      await choose(p);
      await f(p, 'amount').fill('21');
      await f(p, 'send-submit').click();
      await text(p, pattern).waitFor();
      assert.equal(await f(p, 'amount').inputValue(), '21');
    });
  }
}
