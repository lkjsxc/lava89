// Browser-driven setup, receive, and safety states. The existing tab check owns the contact sheet.
import assert from 'node:assert/strict';

export async function walletJourneys({ open, geometry, shots, failures }) {
  const f = (page, name) => page.locator(`[data-f="wallet-${name}"]`);
  async function run(name, width, theme, lang, flow) {
    const { ctx, page } = await open({ name }, width, theme, lang);
    const capture = async (label) => {
      const g = await page.evaluate(geometry);
      assert.ok(
        g.page <= 0 && g.view <= 0,
        `${label} ${width}: sideways scroll ${g.page}/${g.view}`,
      );
      assert.deepEqual(g.outside, [], `${label} ${width}: outside the tile`);
      assert.ok(!/\{\w+\}|undefined|\[object/.test(g.text));
      if (lang === 'en')
        shots.push({ label, width, theme, png: await page.screenshot({ type: 'png' }) });
    };
    try {
      await flow(page, capture);
    } catch (e) {
      failures.push(`${name} ${width} ${theme} ${lang}: ${e.message}`);
    } finally {
      await ctx.close();
    }
  }
  const commands = (page) =>
    page.evaluate(() =>
      window.__posts.filter((m) => m.t === 'wallet.command').map((m) => m.command),
    );
  const wait = (page, phase) => page.locator(`[data-mint-phase="${phase}"]`).first().waitFor();
  async function setup(page, capture) {
    await f(page, 'setup').click();
    await capture('setup-empty');
    const add = async (url) => {
      await f(page, 'mint-address').fill(url);
      await f(page, 'mint-add').click();
    };
    await add('https://mint.example');
    await wait(page, 'checking');
    await capture('setup-checking');
    await wait(page, 'ready');
    await add('https://problem.example');
    await wait(page, 'problem');
    assert.ok(await f(page, 'create').isDisabled());
    await capture('setup-results');
    await f(page, 'trust').check();
    assert.ok(await f(page, 'create').isEnabled());
    await capture('setup-trust');
    assert.equal((await commands(page)).filter((c) => c.confirm).length, 0);
    await f(page, 'create').click();
    await capture('setup-progress');
    await page.locator('.walletv[data-phase="ready"]').waitFor();
    const sent = (await commands(page)).filter((c) => c.confirm);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].mints, ['https://mint.example']);
    await f(page, 'receive').click();
    await capture('receive-empty');
  }
  async function receive(page, capture) {
    await f(page, 'receive').click();
    await capture('receive-before');
    assert.equal((await commands(page)).length, 0);
    await f(page, 'redeem-all').click();
    await page.locator('[data-redeem-phase="redeeming"]').waitFor();
    await capture('redeem-active');
    await page.locator('[data-redeem-phase="redeemed"]').nth(1).waitFor();
    assert.deepEqual(
      (await commands(page)).map((c) => c.type),
      ['redeem'],
    );
    await capture('receive-after');
  }
  async function mixed(page, capture) {
    await f(page, 'receive').click();
    for (const phase of ['ready', 'redeeming', 'redeemed', 'refused', 'untrusted'])
      assert.equal(await page.locator(`[data-redeem-phase="${phase}"]`).count(), 1);
    await capture('receive-mixed');
    const untrusted = page.locator('[data-redeem-phase="untrusted"]');
    assert.equal(await untrusted.locator('button').count(), 0);
    assert.equal((await commands(page)).length, 0);
    await untrusted.scrollIntoViewIfNeeded();
    await capture('receive-untrusted');
  }
  async function pending(page, capture) {
    await page.locator('.wreceive').waitFor();
    await capture('receive-interrupted');
    await f(page, 'retry').click();
    assert.equal((await commands(page))[0].type, 'retry');
  }
  for (const width of [390, 1440])
    for (const theme of ['light', 'dark']) {
      await run('setup', width, theme, 'en', setup);
      await run('incoming', width, theme, 'en', receive);
      await run('incomingMixed', width, theme, 'en', mixed);
      await run('redeemPending', width, theme, 'en', pending);
    }
  for (const width of [390, 1440]) {
    await run('setup', width, 'light', 'ja', setup);
    await run('incomingMixed', width, 'light', 'ja', mixed);
  }
}
