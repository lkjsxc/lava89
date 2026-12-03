// Focused release check. All identities, relays and browser storage are disposable.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { en } from '../src/shared/strings-en.ts';
import { ja } from '../src/shared/strings-ja.ts';
import { createShotWriter } from './shots-provenance.ts';
import {
  extension,
  fixture,
  hasKeyInDom,
  inputKey,
  keyPattern,
  local,
  openColdWorker,
  other,
  publicKey,
} from './smoke-nsec-fixture.mjs';
import { checkReplacement, importKey } from './smoke-nsec-replacement.mjs';
import { accounts } from './smoke-visitors.mjs';

const shots = process.env.LAVA89_NSEC_SHOTS;
const shotWriter = shots ? createShotWriter(process.cwd()) : undefined;
const matrix = shots
  ? [390, 1440].flatMap((width) =>
      (width === 390 ? ['light', 'dark'] : ['light']).flatMap((theme) =>
        ['en', 'ja'].map((lang) => ({ width, theme, lang })),
      ),
    )
  : [390, 1440].map((width) => ({ width, theme: 'light', lang: 'en' }));
let stage = 'fixture setup';
async function openAccount(page, words) {
  await page.locator('.acct').click();
  await page.getByRole('menuitem', { name: words['view.account'], exact: true }).click();
}

async function run(browser, { base, relayUrl, bunkerUrl, remote }, { width, theme, lang }) {
  const words = lang === 'ja' ? ja : en;
  const ctx = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    locale: lang === 'ja' ? 'ja-JP' : 'en-US',
    colorScheme: theme,
    isMobile: width === 390,
    hasTouch: width === 390,
  });
  const save = async (page, scene, row) => {
    if (!shotWriter) return;
    const path = join(shots, `${width}-${theme}-${lang}-${scene}.png`);
    const bounds = await row.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(
      bounds &&
        bounds.x >= 0 &&
        bounds.y >= 0 &&
        bounds.x + bounds.width <= viewport.width &&
        bounds.y + bounds.height <= viewport.height,
      'the full account row must fit in the screenshot',
    );
    await shotWriter.screenshot(page, { path });
    await writeFile(`${path}.bounds`, JSON.stringify(bounds));
  };
  let consoleLeak = false;
  ctx.on('console', (msg) => {
    consoleLeak ||= keyPattern.test(msg.text());
  });
  ctx.on('weberror', (error) => {
    consoleLeak ||= keyPattern.test(error.error().message);
  });
  const assertSafe = async (page) => {
    assert.equal(await hasKeyInDom(page), false, 'DOM exposes a key');
    assert.equal(consoleLeak, false, 'console exposes a key');
  };
  try {
    await ctx.route('**/*', (route) =>
      route.request().url().startsWith(`${base}/`) ? route.continue() : route.abort(),
    );
    await ctx.addInitScript(
      ({ pubkeys, relayUrl, theme, lang, width, extension }) => {
        const pane = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
        const put = (name, value) => {
          if (!localStorage.getItem(`lkjstr:${name}`))
            localStorage.setItem(`lkjstr:${name}`, JSON.stringify(value));
        };
        put('migration', 'owner-audit-1');
        put('settings', { theme, language: lang, relaySync: false });
        put('layout:guest', pane('guest', ['global']));
        put(
          'layout:main',
          width < 500
            ? pane('phone', ['global'])
            : {
                type: 'split',
                id: 'desk',
                dir: 'row',
                sizes: [0.55, 0.45],
                children: [pane('left', ['global']), pane('right', ['home', 'account'])],
              },
        );
        for (const pubkey of pubkeys)
          put(`relays:${pubkey}`, [{ url: relayUrl, read: true, write: true, search: true }]);
        globalThis.nostr = { getPublicKey: async () => extension };
      },
      {
        relayUrl,
        theme,
        lang,
        width,
        extension: extension.pubkey,
        pubkeys: ['', local.pubkey, other.pubkey, extension.pubkey, remote],
      },
    );
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(base);
    stage = `${width}-${theme}-${lang} local key sign-in`;
    await page.locator('.acct.out').click();
    stage = `${width}-${theme}-${lang} local key import`;
    await importKey(page, inputKey);
    stage = `${width}-${theme}-${lang} local signer active`;
    await page.locator('.acct:not(.out)').waitFor();
    stage = `${width}-${theme}-${lang} reopen Accounts after sign-in`;
    await openAccount(page, words);
    const view = page.locator(accounts);
    const row = (pubkey) => view.locator(`.arow[data-key="${pubkey}"]`);
    const localRow = row(local.pubkey);
    const open = localRow.locator('.ahead [data-f="remove"]');
    const box = localRow.locator('.aask-local');
    const cancel = box.locator('[data-f="cancel"]');
    const remove = box.locator('[data-f="remove"]');
    const removeNamed = (name) => box.getByRole('button', { name, exact: true });
    const ack = box.locator('[data-f="remove-ack"]');
    const label = (seconds) => words['account.remove.local.wait'].replace('{seconds}', seconds);
    stage = `${width}-${theme}-${lang} signed profile visible`;
    await localRow.getByText('Aoi', { exact: true }).waitFor();
    stage = `${width}-${theme}-${lang} signed in without exposing a key`;
    await assertSafe(page);
    await save(page, 'row', localRow);
    for (const mode of ['extension', 'bunker']) {
      stage = `${width}-${theme}-${lang} ${mode} key replacement`;
      await checkReplacement({
        page,
        view,
        row: localRow,
        words,
        bunkerUrl,
        mode,
        step: (name) => {
          stage = `${width}-${theme}-${lang} ${mode} replacement ${name}`;
        },
        save:
          shots && width === 390 && theme === 'light'
            ? async (scene) => {
                await assertSafe(page);
                await save(page, scene, localRow);
              }
            : undefined,
      });
    }

    stage = `${width}-${theme}-${lang} immediate cancel and reset`;
    await open.click();
    assert.equal(await remove.innerText(), label(5));
    assert.equal(await cancel.evaluate((el) => el === document.activeElement), true);
    assert.equal(await cancel.isEnabled(), true);
    assert.equal(
      await box.getByText(words['account.remove.local.wallet'], { exact: true }).isVisible(),
      true,
    );
    await assertSafe(page);
    await ack.check();
    assert.equal(await remove.isDisabled(), true);
    await cancel.click();
    await box.waitFor({ state: 'detached' });
    await open.evaluate((el) =>
      el.addEventListener(
        'click',
        () => {
          globalThis.removalOpenedAt = performance.now();
        },
        { once: true, capture: true },
      ),
    );
    await open.click();
    assert.equal(await remove.innerText(), label(5));
    assert.equal(await ack.isChecked(), false);
    await save(page, 'opened', localRow);

    stage = `${width}-${theme}-${lang} countdown and acknowledgement`;
    await removeNamed(label(2)).waitFor();
    await ack.check();
    assert.equal(await remove.isDisabled(), true);
    await assertSafe(page);
    await save(page, 'three-seconds', localRow);
    await removeNamed(label(1)).waitFor();
    assert.equal(await remove.isDisabled(), true);
    await ack.uncheck();
    await removeNamed(words['account.remove']).waitFor();
    assert.ok(await page.evaluate(() => performance.now() - globalThis.removalOpenedAt >= 5000));
    assert.equal(await remove.isDisabled(), true);
    await ack.check();
    assert.equal(await remove.isEnabled(), true);
    await assertSafe(page);
    await save(page, 'enabled', localRow);

    stage = `${width}-${theme}-${lang} view leave and switch`;
    await page.locator('.pane').filter({ has: view }).locator('.tab:not(.active)').first().click();
    await openAccount(page, words);
    await open.click();
    assert.equal(await ack.isChecked(), false);
    await cancel.click();
    await importKey(page, publicKey);
    await row(other.pubkey).locator('.amain[aria-current]').waitFor();
    await open.click();
    await ack.check();
    await row(local.pubkey).locator('[data-f="use"]').click();
    await box.waitFor({ state: 'detached' });
    await open.click();
    assert.equal(await ack.isChecked(), false);
    assert.equal(await remove.innerText(), label(5));

    stage = `${width}-${theme}-${lang} durable local key removal`;
    await row(other.pubkey).locator('[data-f="remove"]').click();
    await row(other.pubkey).waitFor({ state: 'detached' });
    await page.locator('.toast.undo').waitFor();
    if (!(await box.count())) await open.click();
    await ack.check();
    await remove.click();
    await page.locator('.acct.out').waitFor();
    await page.close();
    const fresh = await openColdWorker(ctx, base);
    await fresh.locator('.acct.out').click();
    await fresh.locator(`${accounts} [data-f="create"]`).waitFor();
    assert.equal(await fresh.locator(`${accounts} .arow`).count(), 0);
    await assertSafe(fresh);

    stage = `${width}-${theme}-${lang} other signers`;
    await importKey(fresh, bunkerUrl);
    await fresh.locator('.acct:not(.out)').waitFor();
    await openAccount(fresh, words);
    await fresh.locator(`${accounts} .arow[data-key="${remote}"] .ahead [data-f="remove"]`).click();
    const remoteAsk = fresh.locator(`${accounts} .aask`);
    assert.equal(await remoteAsk.getByText(words['account.remove.remote']).isVisible(), true);
    assert.equal(await remoteAsk.locator('input').count(), 0);
    assert.equal(await remoteAsk.locator('[data-f="remove"]').isEnabled(), true);
    await remoteAsk.locator('[data-f="remove"]').click();
    await fresh.locator('.acct.out').click();
    await importKey(fresh, publicKey);
    await fresh.locator('.acct:not(.out)').waitFor();
    await openAccount(fresh, words);
    await fresh.locator(`${accounts} [data-f="extension"]`).click();
    await fresh
      .locator(`${accounts} .arow[data-key="${extension.pubkey}"] [data-f="remove"]`)
      .click();
    await fresh.locator(`${accounts} .arow[data-key="${other.pubkey}"].on`).waitFor();
    await fresh.locator('.toast.undo').waitFor();
    assert.equal(await fresh.locator(`${accounts} .aask`).count(), 0);
    await assertSafe(fresh);
  } finally {
    await ctx.close();
  }
}

let services, browser;
try {
  if (shots) await mkdir(shots, { recursive: true });
  services = await fixture();
  browser = await chromium.launch({
    executablePath: process.env.LAVA89_CHROME,
    args: [
      '--no-sandbox',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  });
  for (const entry of matrix) await run(browser, services, entry);
  assert.equal(services.relay.published.length, 0);
  console.log('ok nsec removal');
} catch {
  // Playwright diagnostics can include text passed to fill(). Never print them in this fixture.
  console.error(`nsec removal check failed during ${stage}`);
  process.exitCode = 1;
} finally {
  try {
    await browser?.close();
  } finally {
    await services?.close();
  }
}
