// Run the exact wish scenarios from smoke:served as a focused release check.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createRealFixture } from './smoke-real-fixture.mjs';
import { runRealWishes } from './smoke-real-wishes.mjs';
import { seedLayouts } from './smoke-seed.mjs';
import { accounts, installExtension, npub } from './smoke-visitors.mjs';

async function readOnlySwitch(browser, base, fixture, errors) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  try {
    await seedLayouts(ctx);
    await ctx.route('**/*', (route) =>
      route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
    );
    await ctx.exposeFunction('fixtureSign', fixture.fixtureSign);
    await installExtension(ctx, fixture.relayUrl, fixture.fixture.note.pubkey, errors);
    const page = await ctx.newPage();
    await page.goto(base);
    await page.locator('.view[data-kind="global"] .note').first().waitFor();
    await page.locator('.acct.out').click();
    await page.locator(`${accounts} [data-f="extension"]`).click();
    await page.locator('.view[data-kind="home"] .note').first().waitFor();
    await page.locator('.acct').click();
    await page.locator('.menu button', { hasText: 'Accounts' }).click();
    await page.locator(`${accounts} input`).fill(npub);
    await page.locator(`${accounts} input`).press('Enter');
    await page.locator('.acct .ro').waitFor();
    await page.locator('.view[data-kind="global"]:visible .note').first().waitFor();
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.note .act.off').length > 0 &&
        document.querySelectorAll('.note button.act.a-reply:not(.off)').length === 0,
    );
  } finally {
    await ctx.close();
  }
}

const fixture = await createRealFixture();
const errors = [];
let browser;
let checks = 0;
try {
  const base = await new Promise((done, fail) => {
    fixture.server.stdout.once('data', (data) => done(String(data).trim()));
    fixture.server.once('exit', (code) => fail(new Error(`server exited ${code}`)));
  });
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox', '--disable-background-networking', '--ignore-certificate-errors'],
  });
  await runRealWishes({
    ...fixture,
    browser,
    base,
    errors,
    check(name, ok = true) {
      assert.ok(ok, name);
      checks++;
    },
  });
  await readOnlySwitch(browser, base, fixture, errors);
  checks++;
  assert.equal(errors.length, 0, 'wish scenario page errors');
  console.log(`ok real wishes: ${checks} checks`);
} finally {
  try {
    await browser?.close();
  } finally {
    await fixture.close();
  }
}
