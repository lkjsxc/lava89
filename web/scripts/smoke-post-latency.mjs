// Run against a production archive with local relay and account fixtures only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { postFixture } from './smoke-post-latency-fixture.mjs';
import { seedLayouts } from './smoke-seed.mjs';
import { accounts } from './smoke-signer-support.mjs';

const baseline = process.argv.includes('--baseline');
const resultPath = process.env.LAVA89_POST_REPORT;
const selected = process.env.LAVA89_POST_CASES?.split(',');
const signerFailure = (name) => /^signer-(unreachable|rejected|auth|read-closed)/.test(name);
const suite = [
  [
    'mixed',
    'local',
    ['fast', 'silent', 'slow-connect', 'auth', 'rate', 'blocked', 'late', 'close', 'cold'],
  ],
  ['auth-write', 'local', ['auth']],
  ['late-write', 'local', ['late']],
  ['slow-connect', 'local', ['slow-connect']],
  ['no-ack', 'local', ['silent']],
  ['extension', 'extension', ['fast', 'silent']],
  ['signer-slow', 'remote', ['fast', 'silent'], ['slow', 'cold']],
  ['signer-unreachable', 'remote', ['fast'], ['cold']],
  ['signer-rejected', 'remote', ['fast'], ['reject']],
  ['signer-auth', 'remote', ['fast'], ['auth']],
  ['signer-read-closed', 'remote', ['fast'], ['closed']],
  ['signer-fallback', 'remote', ['fast'], ['reject', 'fast']],
  ['signer-rejected-and-unreachable', 'remote', ['fast'], ['reject', 'cold']],
];

async function observe(context, config, pubkey) {
  await context.addInitScript(
    ({ config, pubkey }) => {
      const routes = JSON.stringify(config);
      for (const account of ['', pubkey]) localStorage.setItem(`lkjstr:relays:${account}`, routes);
      const mark = (type) => (window.postTiming[type] ??= Date.now());
      window.postTiming = {};
      window.postErrors = [];
      let req;
      function observePort(port) {
        const post = port.postMessage.bind(port);
        port.postMessage = (message, ...rest) => {
          if (
            message.t === 'act' &&
            message.action.a === 'publish' &&
            message.action.what.k === 'note'
          ) {
            req = message.req;
            mark('dispatch');
          }
          return post(message, ...rest);
        };
        port.addEventListener('message', ({ data }) => {
          if (data.t === 'accounts' && data.active)
            localStorage.setItem(`lkjstr:relays:${data.active}`, routes);
          if (!req || data.req !== req) return;
          if (data.t === 'sign') mark('sign-request');
          if (data.t === 'publish.signed') mark('signed');
          if (data.t === 'result') {
            mark('result');
            if (data.error?.code) window.postErrors.push(data.error.code);
          }
        });
      }
      for (const type of ['SharedWorker', 'Worker']) {
        const Native = window[type];
        if (!Native) continue;
        window[type] = class extends Native {
          constructor(...args) {
            super(...args);
            observePort(this.port ?? this);
          }
        };
      }
      document.addEventListener(
        'click',
        (event) => {
          const button = event.target.closest('button');
          if (button?.textContent.trim() !== 'Post' || !button.closest('[data-kind="compose"]'))
            return;
          mark('press');
          function paint() {
            const view =
              button.closest('[data-kind="compose"]') ??
              document.querySelector('.view[data-kind="compose"]');
            const field = view?.querySelector('textarea');
            const phase = view?.querySelector('.csend')?.dataset.phase;
            const draft = view?.querySelector('.cdraft');
            if (field?.value === '' && (phase || draft)) mark('feedback');
            if (phase === 'sent') mark('sent');
            if (phase === 'retrying' || draft?.dataset.phase === 'retrying') mark('retrying');
            if (draft && window.postErrors.length) mark('error');
            if (!window.postTiming.sent && !window.postTiming.error) requestAnimationFrame(paint);
          }
          requestAnimationFrame(paint);
        },
        true,
      );
      window.nostr = {
        getPublicKey: async () => pubkey,
        async signEvent(event) {
          if (event.kind === 1) await new Promise((resolve) => setTimeout(resolve, 450));
          const signed = await window.fixtureSign(event);
          if (event.kind === 1) mark('sign-reply');
          return signed;
        },
      };
    },
    { config, pubkey },
  );
}

async function signIn(page, signer, configuredBunker) {
  await page.locator('.acct.out').click();
  const add = page.locator(accounts);
  if (signer === 'remote') {
    await add.locator('input').first().fill(configuredBunker);
    await add.locator('input').first().press('Enter');
  } else {
    await add.locator(`[data-f="${signer === 'local' ? 'create' : 'extension'}"]`).click();
  }
  await page.locator('.acct:not(.out)').waitFor();
  if (signer === 'local') await page.locator('.kbox [data-f="done"]').click();
}

async function scenario(browser, fixture, [name, signer, writes, signers = []], report) {
  const text = `Post timing fixture ${name} ${randomUUID()}`;
  const relay = fixture.caseRoutes(name, writes, signers, text);
  const row = (report[name] = { signer, writes, signers, stages: {}, wire: [] });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: 'en-US',
  });
  let page;
  const errors = [];
  try {
    await context.route('**/*', (route) =>
      route.request().url().startsWith(`${fixture.base}/`) ? route.continue() : route.abort(),
    );
    await seedLayouts(context);
    await context.exposeFunction('fixtureSign', fixture.sign);
    await observe(
      context,
      [
        { url: relay.readerUrl, read: true, write: false, search: true },
        ...relay.writeUrls.map((url) => ({ url, read: false, write: true, search: false })),
      ],
      fixture.pubkey,
    );
    page = await context.newPage();
    page.on('pageerror', (err) => errors.push(err.name));
    await page.goto(fixture.base);
    await page.locator('.view[data-kind="global"] .note').first().waitFor();
    await signIn(page, signer, relay.bunkerUrl);
    const view = page.locator('.view[data-kind="compose"]:visible');
    await view.locator('textarea').fill(text);
    relay.begin();
    await view.getByRole('button', { name: 'Post', exact: true }).click();
    if (name === 'signer-slow') {
      // Deliver a fresh event into a real visible read window with the signer still held.
      const content = `Reader stays live during signing ${randomUUID()}`;
      const event = await fixture.sign({
        pubkey: fixture.pubkey,
        kind: 1,
        created_at: Math.floor(Date.now() / 1000),
        content,
        tags: [],
      });
      relay.reader.add(event);
      await page
        .locator('.view[data-kind="global"] .note')
        .getByText(content, { exact: true })
        .waitFor({ timeout: 7000 });
      await page.evaluate(async () => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        window.postTiming.readPaint = Date.now();
        if (window.postTiming.signed) throw new Error('signer replied before the read painted');
      });
    }
    const expected = name === 'no-ack' ? 'retrying' : signerFailure(name) ? 'error' : 'sent';
    const limit =
      baseline && expected === 'error'
        ? 64_000
        : expected === 'sent' && !['signer-slow', 'late-write'].includes(name)
          ? 7000
          : expected === 'retrying'
            ? 32_000
            : 17_000;
    await page.waitForFunction((stage) => window.postTiming[stage], expected, { timeout: limit });
    assert.equal(errors.length, 0, `${name} had browser page errors`);
    const recorded = await page.evaluate(() => ({
      stamps: window.postTiming,
      errors: window.postErrors,
    }));
    const t = recorded.stamps.press;
    row.stages = Object.fromEntries(Object.entries(recorded.stamps).map(([k, v]) => [k, v - t]));
    row.wire = relay.marks.map(({ at, ...m }) => ({ ...m, ms: at - t }));
    row.errors = recorded.errors;
    assert.ok(row.stages.feedback < 1000, `${name} feedback ${row.stages.feedback}ms`);
    const firstOk = row.wire.find((m) => m.type === 'ok');
    if (expected === 'sent') {
      assert.ok(
        firstOk && row.stages.sent >= firstOk.ms && row.stages.sent - firstOk.ms < 1500,
        `${name} visible result did not follow first OK: ${JSON.stringify(row)}`,
      );
    } else {
      assert.ok(!firstOk && row.stages.sent === undefined, `${name} invented success`);
    }
    if (name === 'mixed') {
      assert.ok(
        ['fast', 'auth'].includes(firstOk?.route),
        'first acceptance came from a late route',
      );
      assert.ok(row.stages.sent < 1500);
    }
    if (name === 'extension' || name === 'signer-slow')
      assert.ok(row.wire.some((m) => m.type === 'write' && m.route === 'silent'));
    if (name === 'auth-write') assert.ok(row.wire.some((m) => m.type === 'auth'));
    if (name === 'signer-slow') {
      assert.ok(row.stages.readPaint < row.stages.signed && row.stages.signed >= 11_500);
      if (!baseline)
        assert.ok(
          row.wire.some((m) => m.type === 'sign-connect-closed' && m.ms < row.stages.signed),
          'unopened signer socket survived into the reply',
        );
    }
    if (expected === 'error') {
      assert.equal(row.stages.signed, undefined);
      assert.ok(row.errors.some((code) => code === 'signer-missing' || code === 'signer-timeout'));
      if (!baseline)
        assert.ok(
          row.stages.error < (signers.includes('cold') ? 12_500 : 2200),
          `${name} error took ${row.stages.error}ms`,
        );
    }
    console.log(`ok ${name} ${JSON.stringify(row.stages)}`);
  } catch (error) {
    row.checkFailure = error.message.split('\n')[0];
    if (page) {
      const t = await page.evaluate(() => window.postTiming).catch(() => ({}));
      row.stages = t.press
        ? Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v - t.press]))
        : {};
      row.wire = relay.marks.map(({ at, ...m }) => ({ ...m, ms: at - (t.press ?? at) }));
    }
    console.error(`FAIL ${name}: ${row.checkFailure}`);
    process.exitCode = 1;
  } finally {
    await context.close();
  }
}

const report = {};
const cases = suite.filter(([name]) => !selected || selected.includes(name));
assert.ok(cases.length, 'at least one post timing case is required');
const fixture = await postFixture(resolve(process.env.LKJSTR_SMOKE_DIST ?? 'dist'));
let browser;
try {
  browser = await chromium.launch({
    executablePath:
      process.env.LAVA89_CHROME ??
      `${process.env.HOME}/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome`,
    args: ['--no-sandbox', '--disable-background-networking'],
  });
  // Run the one-minute baseline cases together. Contexts share no storage or relay paths.
  const failures = cases.filter(([name]) => signerFailure(name));
  const remaining = cases.filter(([name]) => !signerFailure(name));
  await Promise.all(failures.map((test) => scenario(browser, fixture, test, report)));
  for (let i = 0; i < remaining.length; i += 3)
    await Promise.all(
      remaining.slice(i, i + 3).map((test) => scenario(browser, fixture, test, report)),
    );
} finally {
  await browser?.close();
  await fixture.close();
  if (resultPath) await writeFile(resultPath, `${JSON.stringify(report, null, 2)}\n`);
}
