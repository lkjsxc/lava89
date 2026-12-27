// Real Worker and isolated loopback relay. The optional look run uses the same scenarios.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { configureAccount, expect, openContext, startRelay } from './react-now-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const dist = resolve(process.env.LKJSTR_SMOKE_DIST ?? join(repo, 'dist'));
const shots = process.env.LKJSTR_RETRY_SHOTS;
const diagnostic = process.argv.includes('--diagnostic');
const pane = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
const words = /^(Retry|再送信)$/;
const retrying = /^(Retrying… \(attempt [1-9]\d*\)|再送中…（[1-9]\d*回目）)$/;
const compose = '.view[data-kind="compose"]:visible';
const home = '.view[data-kind="home"]:visible';
const cases = ['signer', 'refused', 'dropped', 'offline'];
const views = shots
  ? [390, 1440].flatMap((width) =>
      ['light', 'dark'].flatMap((theme) => ['en', 'ja'].map((lang) => ({ width, theme, lang }))),
    )
  : [{ width: 1440, theme: 'light', lang: 'en' }];

function signer() {
  const key = schnorr.utils.randomSecretKey();
  const pubkey = Buffer.from(schnorr.getPublicKey(key)).toString('hex');
  return {
    pubkey,
    sign({ kind, content, tags, created_at }) {
      const id = createHash('sha256')
        .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
        .digest('hex');
      const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex');
      return { id, pubkey, kind, content, tags, created_at, sig };
    },
  };
}

async function counts(page, text) {
  const field = page.locator(compose);
  const feed = page.locator(home);
  const button = (root) => root.getByRole('button', { name: words });
  const inPost = await button(field.locator('.cdraft').filter({ hasText: text })).count();
  const inHome = await button(feed.locator('.note').filter({ hasText: text })).count();
  return {
    post: inPost,
    home: inHome,
    elsewhere: (await button(page).count()) - inPost - inHome,
  };
}

async function inspect(page) {
  // Read each live status node once and identify the surface that announced it.
  const selectors = {
    'Post draft': `${compose} .cdraft span[aria-live]`,
    'Post status': `${compose} [role="status"]`,
    'Home draft': `${home} .home-draft .cresult`,
    'Home signed note': `${home} .note:not(.home-draft) .post-recovery > span`,
    Toast: '.toast:visible',
  };
  const marks = {};
  for (const [surface, selector] of Object.entries(selectors))
    marks[surface] = (await page.locator(selector).allTextContents()).map((text) => text.trim());
  return marks;
}

async function run(browser, mode, { width, theme, lang }) {
  const label = `${mode}-${width}-${theme}-${lang}`;
  const body = lang === 'ja' ? 'ローカルリレーへの投稿テスト' : 'A post to the local test relay';
  const next = `${body} 2`;
  const title = `${body} 1`;
  const twoCancelledDrafts = mode === 'signer' && !shots && !diagnostic;
  const wire = [];
  const heldSignatures = new Map();
  let accepting = false;
  let accepted;
  let signatures = 0;
  const fixture = await startRelay(repo, dist, {
    onPublish({ event, reply, drop }) {
      if (event.kind !== 1 || !event.content.startsWith(body)) return reply(true);
      wire.push(event);
      if (accepting) accepted = reply;
      else if (mode === 'refused') reply(false);
      else if (mode === 'dropped') drop();
    },
  });
  const account = signer();
  const now = Math.floor(Date.now() / 1000);
  fixture.add(
    account.sign({
      kind: 10002,
      content: '',
      tags: [['r', fixture.relayUrl]],
      created_at: now - 5,
    }),
  );
  fixture.add(
    account.sign({ kind: 1, content: 'Local timeline fixture', tags: [], created_at: now - 4 }),
  );
  const layout = {
    type: 'split',
    dir: width === 390 ? 'col' : 'row',
    id: 'retry',
    children: [pane('timeline', ['home', 'settings']), pane('editor', ['compose', 'docs'])],
    sizes: [0.5, 0.5],
  };
  let context;
  try {
    context = await openContext(browser, {
      ...fixture,
      width,
      theme,
      locale: lang === 'ja' ? 'ja-JP' : 'en-US',
    });
    await configureAccount(
      context,
      { pubkey: account.pubkey, relayUrl: fixture.relayUrl, layout },
      (event) => {
        if (event.kind === 1 && event.content.startsWith(body)) {
          signatures++;
          if (mode === 'signer' && !accepting)
            return new Promise((resolve) => {
              heldSignatures.set(event.content, () => resolve(account.sign(event)));
            });
        }
        return account.sign(event);
      },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(18_000);
    await page.goto(fixture.base);
    await page.locator('.acct.out').click();
    await page.locator('[data-f="extension"]:visible').click();
    await page.locator('.acct:not(.out)').waitFor();
    await page.locator(home).getByText('Local timeline fixture').waitFor();
    const show = (kind) => page.locator(`.tab[data-view="${kind}"] > .tab-pick`).click();
    await show('settings');
    const post = page.locator(compose);
    const field = post.locator('textarea');
    const send = async (text) => {
      await field.fill(text);
      await post.locator('.cbar .primary').click();
    };
    const postRowFor = (text) => post.locator('.cdraft').filter({ hasText: text });
    const homeRowFor = (text) => page.locator(home).locator('.note').filter({ hasText: text });
    const cancelSignature = async (text) => {
      const reply = await expect.find(() => heldSignatures.get(text));
      const draft = postRowFor(text);
      await draft.locator('.signer-cancel').click();
      await draft.and(post.locator('[data-phase="failed"]')).waitFor();
      // The extension stays open after app cancellation. Deliver its stale signature to free its slot.
      heldSignatures.delete(text);
      reply();
    };
    const row = postRowFor(title);
    const shot = (phase) =>
      shots && page.screenshot({ path: join(shots, `${label}-${phase}.png`) });
    if (mode === 'offline') {
      fixture.setUnavailable(true);
      await context.setOffline(true);
    }
    await send(title);
    if (mode === 'signer') {
      await cancelSignature(title);
    } else {
      const phase = mode === 'refused' ? 'refused' : 'retrying';
      await row.and(post.locator(`[data-phase="${phase}"]`)).waitFor({ timeout: 42_000 });
    }
    const before = await counts(page, title);
    console.log(JSON.stringify({ label, composer: before, marks: await inspect(page) }));
    await shot('composer');
    if (!diagnostic) {
      assert.equal(before.home, 0);
      assert.equal(before.elsewhere, 0);
      if (mode === 'refused' || mode === 'signer') assert.equal(before.post, 1);
      else assert.ok(before.post <= 1);
    }

    if (twoCancelledDrafts) {
      await send(next);
      await cancelSignature(next);
      await postRowFor(next).getByRole('button', { name: words }).waitFor();
      assert.deepEqual(await counts(page, title), { post: 1, home: 0, elsewhere: 1 });
      assert.deepEqual(await counts(page, next), { post: 1, home: 0, elsewhere: 1 });
      await field.fill('The draft currently being typed');
      await show('docs');
      await show('home');
      await homeRowFor(title).getByRole('button', { name: words }).waitFor();
      await homeRowFor(next).getByRole('button', { name: words }).waitFor();
      assert.deepEqual(await counts(page, title), { post: 0, home: 1, elsewhere: 1 });
      assert.deepEqual(await counts(page, next), { post: 0, home: 1, elsewhere: 1 });
      await show('settings');
      await show('compose');
      assert.equal(await field.inputValue(), 'The draft currently being typed');
    }
    await page // a phone closes the tab in front at the bar's end
      .locator(
        '.tab[data-view="compose"] button.x, .pane:has(.tab.active[data-view="compose"]) > .strip > .edge-x',
      )
      .filter({ visible: true })
      .click();
    await post.waitFor({ state: 'hidden' });
    await show('home');
    const after = await counts(page, title);
    const closedMarks = await inspect(page);
    await shot('closed');
    console.log(
      JSON.stringify({ label, closed: after, marks: closedMarks, wire: wire.length, signatures }),
    );
    if (diagnostic) return;

    const homeRow = homeRowFor(title);
    if (mode === 'signer' || mode === 'refused')
      assert.deepEqual(after, { post: 0, home: 1, elsewhere: Number(twoCancelledDrafts) });
    if (mode === 'dropped' || mode === 'offline') {
      assert.equal(after.post, 0);
      assert.equal(after.elsewhere, 0);
      assert.ok(after.home <= 1);
      await homeRow.locator('.post-recovery').waitFor();
    }
    if (mode === 'dropped') return;
    const retry = homeRow.getByRole('button', { name: words });
    await retry.waitFor();
    const beforeRecovery = wire.length;
    if (mode === 'signer') assert.equal(beforeRecovery, 0, 'cancelled signatures never publish');
    accepting = true;
    // Deliver manual Retry and the online wake in the same browser turn.
    await retry.evaluate((button) => {
      window.dispatchEvent(new Event('online'));
      button.click();
    });
    fixture.setUnavailable(false);
    await context.setOffline(false);
    await expect.find(() => accepted, 25_000);
    if (mode === 'offline') {
      await homeRow.getByText(retrying).waitFor();
      assert.equal(await homeRow.getByRole('button', { name: words }).count(), 0);
    }
    accepted(true);
    await homeRow.locator('.post-recovery').waitFor({ state: 'detached' });
    assert.equal(wire.length - beforeRecovery, 1);
    if (mode === 'signer') {
      assert.deepEqual(
        wire.map((event) => event.content),
        [title],
      );
      if (twoCancelledDrafts) await homeRowFor(next).getByRole('button', { name: words }).waitFor();
    }
    assert.equal(signatures, mode === 'signer' ? 2 + Number(twoCancelledDrafts) : 1);
    if (mode !== 'signer') assert.equal(new Set(wire.map((event) => event.id)).size, 1);
  } finally {
    await context?.close();
    await fixture.close();
  }
}

if (shots) await mkdir(shots, { recursive: true });
const browser = await chromium.launch({
  args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
try {
  const tests = views.flatMap((view) => cases.map((mode) => () => run(browser, mode, view)));
  const failures = [];
  for (let i = 0; i < tests.length; i += 4) {
    const batch = await Promise.allSettled(tests.slice(i, i + 4).map((test) => test()));
    for (const result of batch) if (result.status === 'rejected') failures.push(result.reason);
  }
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exitCode = 1;
  else
    console.log(
      `ok ${diagnostic ? 'retry reproduction' : 'retry once'} (${views.length} viewport, theme and language combinations)`,
    );
} finally {
  await browser.close();
}
