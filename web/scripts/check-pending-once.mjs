// A post being sent shows once: the real Worker, an isolated loopback relay, and every DOM change counted.
// The Worker draws a signed note before it reports the id (that waits for the durable checkpoint), so a page
// that matched its draft only by id showed the draft and the note together for that gap.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { chromium } from 'playwright-core';
import { configureAccount, expect, openContext, startRelay } from './react-now-fixture.mjs';

const repo = resolve(import.meta.dirname, '../..');
const dist = resolve(process.env.LKJSTR_SMOKE_DIST ?? join(repo, 'dist'));
const pane = (id, tabs) => ({ type: 'pane', id, tabs, active: tabs[0] });
const only = process.argv.slice(2);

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

// In every page: the most copies of `text` visible at once, checked on every DOM change and every 50 ms.
function watchCopies(text) {
  const seen = { max: 0, worst: [], shown: false };
  window.__copies = seen;
  const count = () => {
    const found = [];
    for (const el of document.querySelectorAll('.note, .cdraft')) {
      if (el.parentElement?.closest('.note, .cdraft')) continue;
      if (!el.textContent?.includes(text) || !el.checkVisibility()) continue;
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const kind = el.closest('.view')?.getAttribute('data-kind');
      found.push(`${kind} ${el.className} ${el.getAttribute('data-phase') ?? ''}`.trim());
    }
    seen.shown ||= found.length > 0;
    if (found.length > seen.max) (seen.max = found.length), (seen.worst = found);
  };
  const watch = () =>
    new MutationObserver(count).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  watch();
  setInterval(count, 50);
}

const FIXTURE = 'Local timeline fixture';
const reply = (modifiers) => async (page) => {
  const note = page.locator('.view[data-kind="home"]:visible .note').filter({ hasText: FIXTURE });
  await note.first().locator('.a-reply').click({ modifiers });
  await page.locator('.view[data-kind="thread"]:visible textarea').waitFor();
};
const hold =
  (ms) =>
  ({ reply }) =>
    setTimeout(() => reply(true), ms);

const scenarios = {
  // From the Post tab beside Home, with a fast and a slow relay and a slow signer.
  fast: {},
  slow: { relay: hold(2500), signDelay: 1500 },
  // A refusal, then Retry from the kept draft.
  refused: {
    relay: ({ reply, n }) => reply(n > 1),
    async during({ page }) {
      await page
        .getByRole('button', { name: /^Retry$/ })
        .first()
        .click({ timeout: 20_000 });
    },
  },
  // The relay drops the socket; the engine's outbox resends the same event.
  dropped: {
    relay: ({ drop, reply, n }) => (n === 1 ? drop() : setTimeout(() => reply(true), 300)),
    settle: 12_000,
  },
  // A second page on the same shared Worker.
  secondPage: { second: true, relay: hold(2500) },
  // Reloaded before any relay answered; the retained event resumes.
  reload: {
    relay: ({ reply, n }) => n > 1 && setTimeout(() => reply(true), 1000),
    async during({ page, wire }) {
      await expect.find(() => wire.length > 0, 15_000);
      await page.reload();
    },
    settle: 8_000,
  },
  // A reply written in the thread that took Home's place, and one in a thread beside Home.
  reply: { composer: 'thread', start: reply([]), relay: hold(1500) },
  replyBesideHome: { composer: 'thread', start: reply(['Shift']), relay: hold(1500) },
  quote: {
    relay: hold(1500),
    async start(page) {
      const note = page
        .locator('.view[data-kind="home"]:visible .note')
        .filter({ hasText: FIXTURE });
      await note.first().locator('.a-repost').click();
      await page.getByRole('menuitem', { name: 'Quote' }).click();
    },
  },
};

async function scenario(browser, name, opts) {
  const body = `Pending once ${name} ${Date.now()}`;
  const wire = [];
  const fixture = await startRelay(repo, dist, {
    echo: true,
    onPublish({ event, reply, drop }) {
      if (event.kind !== 1 || !event.content.startsWith(body)) return reply(true);
      wire.push(event.id);
      if (opts.relay) opts.relay({ reply, drop, n: wire.length });
      else reply(true);
    },
  });
  const account = signer();
  const now = Math.floor(Date.now() / 1000);
  const relays = { kind: 10002, content: '', tags: [['r', fixture.relayUrl]], created_at: now - 5 };
  fixture.add(account.sign(relays));
  fixture.add(account.sign({ kind: 1, content: FIXTURE, tags: [], created_at: now - 4 }));
  const layout = {
    type: 'split',
    dir: 'row',
    id: 'pending-once',
    children: [pane('timeline', ['home', 'settings']), pane('editor', ['compose', 'docs'])],
    sizes: [0.5, 0.5],
  };
  const context = await openContext(browser, { ...fixture, width: 1440, theme: 'light' });
  try {
    const config = { pubkey: account.pubkey, relayUrl: fixture.relayUrl, layout, dedicated: false };
    await configureAccount(context, config, async (event) => {
      if (opts.signDelay) await new Promise((done) => setTimeout(done, opts.signDelay));
      return account.sign(event);
    });
    await context.addInitScript(watchCopies, body);
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(fixture.base);
    await page.locator('.acct.out').click();
    await page.locator('[data-f="extension"]:visible').click();
    await page.locator('.acct:not(.out)').waitFor();
    await page.locator('.view[data-kind="home"]:visible').getByText(FIXTURE).first().waitFor();
    const pages = [page];
    if (opts.second) {
      const two = await context.newPage();
      await two.goto(fixture.base);
      await two.locator('.acct:not(.out)').waitFor();
      pages.push(two);
    }
    await opts.start?.(page);
    const post = page.locator(`.view[data-kind="${opts.composer ?? 'compose'}"]:visible`);
    await post.locator('textarea').fill(body);
    await post.locator('.cbar .primary').click();
    await opts.during?.({ page, wire });
    // Until the first relay accepts it, and then a moment for the result to settle.
    await expect.find(() => wire.length > 0, 15_000);
    await new Promise((done) => setTimeout(done, opts.settle ?? 5_000));
    assert.equal(new Set(wire).size, 1, `${name}: one event reaches the relay`);
    for (const [i, one] of pages.entries()) {
      const seen = await one.evaluate(() => window.__copies);
      assert.ok(seen.shown, `${name} page ${i + 1}: the post appears`);
      assert.equal(
        seen.max,
        1,
        `${name} page ${i + 1}: shown at once as ${seen.worst.join(' + ')}`,
      );
    }
    console.log(`ok ${name}: one copy, ${wire.length} send(s) of one event`);
  } finally {
    await context.close();
    await fixture.close();
  }
}

const browser = await chromium.launch({
  args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
try {
  const failures = [];
  for (const [name, opts] of Object.entries(scenarios)) {
    if (only.length && !only.includes(name)) continue;
    await scenario(browser, name, opts).catch((error) => failures.push(error));
  }
  for (const error of failures) console.error(String(error.message ?? error));
  assert.equal(failures.length, 0, `${failures.length} scenario(s) showed a post twice or failed`);
  console.log('ok pending once');
} finally {
  await browser.close();
}
