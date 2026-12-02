// Run the exact wish scenarios from smoke:served as a focused release check.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createRealFixture } from './smoke-real-fixture.mjs';
import { runRealWishes } from './smoke-real-wishes.mjs';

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
  assert.equal(errors.length, 0, 'wish scenario page errors');
  console.log(`ok real wishes: ${checks} checks`);
} finally {
  try {
    await browser?.close();
  } finally {
    await fixture.close();
  }
}
