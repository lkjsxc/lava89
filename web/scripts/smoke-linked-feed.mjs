import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { bech32 } from '@scure/base';
import { signed } from '../../scripts/nostr/test-fixture.mjs';

export function linkedFeedFixture(now) {
  const title = 'Linked fixture feed';
  const identifier = Buffer.from('linked-fixture');
  const kind = Buffer.alloc(4);
  kind.writeUInt32BE(31890);
  const expression = ['intersection', ['kind', 1], ['tag', '#t', 'napplet-fixture']];
  const event = signed('', '', now, {
    kind: 31890,
    tags: [
      ['d', identifier.toString()],
      ['title', title],
      ['feed', JSON.stringify(expression)],
    ],
  });
  const pointer = Buffer.concat([
    Buffer.from([0, identifier.length]),
    identifier,
    Buffer.from([2, 32]),
    Buffer.from(event.pubkey, 'hex'),
    Buffer.from([3, 4]),
    kind,
  ]);
  return { title, expression, event, ref: bech32.encode('naddr', bech32.toWords(pointer), 5000) };
}

export async function waitForLinkedFeed(page, content, title) {
  const feed = page.locator('.view[data-kind="custom"]');
  await feed.getByText(content, { exact: true }).waitFor();
  await page.getByTitle(title, { exact: true }).and(page.locator('.tab.active')).waitFor();
  assert.equal(
    await feed
      .locator('button')
      .filter({ hasText: /^Save to my tabs$/ })
      .count(),
    0,
  );
}

export async function checkLinkedFeeds({ context, base, actor, linkedFeed }) {
  const capture = process.env.LAVA89_LINKED_FEED_CAPTURES;
  if (capture) mkdirSync(capture, { recursive: true });
  const saved = {
    id: 'saved-fixture',
    title: 'Saved fixture feed',
    customFeed: linkedFeed.expression,
    address: linkedFeed.ref,
  };
  const library = JSON.stringify({ tabs: [saved], hidden: [] });
  for (const [width, locale] of [
    [390, 'en-US'],
    [390, 'ja-JP'],
    [1440, 'en-US'],
    [1440, 'ja-JP'],
  ]) {
    const ctx = await context(width, 'light', true, locale);
    try {
      await ctx.addInitScript((value) => {
        if (location.protocol !== 'http:' || sessionStorage.getItem('linked-feed-fixture')) return;
        localStorage.setItem('lkjstr:custom-tabs', value);
        sessionStorage.setItem('linked-feed-fixture', 'true');
      }, library);
      const page = await ctx.newPage();
      await page.goto(base);
      const japanese = locale === 'ja-JP';
      const tile = page.locator('.pane.cur');
      await page
        .locator('.bar')
        .getByTitle(japanese ? /^新しいタブ/ : /^New tab/)
        .click();
      const launcher = tile.locator('.launcher');
      await launcher
        .getByRole('button', { name: japanese ? /^ナプレット/ : /^Napplets/ })
        .waitFor();
      await launcher.getByRole('button', { name: japanese ? /^グローバル/ : /^Global/ }).waitFor();
      assert.equal(
        await launcher
          .getByText(/Your tabs|Make a tab|自分のタブ|タブを作る|Saved fixture feed/)
          .count(),
        0,
      );
      if (capture) {
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({
          path: join(capture, `new-tab-${width}-${locale.slice(0, 2)}.png`),
        });
      }
      if (width === 1440 && !japanese) {
        await page.goto(`${base}/open/${linkedFeed.ref}`);
        await waitForLinkedFeed(page, actor.content, linkedFeed.title);
        await tile.getByTitle('Tile menu', { exact: true }).click();
        const menu = page.locator('.menu');
        await menu.getByText('Copy link', { exact: true }).waitFor();
        assert.equal(await menu.getByText(/^(Edit|Duplicate|Delete|Publish)$/).count(), 0);
        await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
        await menu.getByRole('menuitem', { name: 'Copy link' }).click();
        await page.getByText('Copied', { exact: true }).waitFor();
        // Since 2026-12-04 a tab's Copy link is its portable tab link, carrying the feed's address.
        assert.match(
          await page.evaluate(() => navigator.clipboard.readText()),
          /^https:\/\/lava89\.lkjsxc\.com\/t\/custom\?ref=naddr1[a-z0-9]+$/,
        );
        await page.locator('.bar [data-tab-search]').click();
        const search = page.locator('.tsearch input');
        await search.fill(saved.title);
        assert.equal(
          await page.locator('.tsearch .titem').getByText(saved.title, { exact: true }).count(),
          0,
        );
        const tabs = page.locator('.tab[data-view^="custom"]');
        const opened = await tabs.count();
        await search.fill(linkedFeed.ref);
        await search.press('Enter');
        await tabs.nth(opened).waitFor({ state: 'attached' });
        await waitForLinkedFeed(page, actor.content, linkedFeed.title);

        await page.evaluate((state) => {
          const tab = 'custom~2';
          localStorage.setItem(
            'lkjstr:layout:guest',
            JSON.stringify({ type: 'pane', id: 'g', tabs: [tab], active: tab }),
          );
          localStorage.setItem(`lkjstr:view:guest1:${tab}`, JSON.stringify(state));
        }, saved);
        await page.reload();
        await waitForLinkedFeed(page, actor.content, saved.title);
      }
      assert.equal(await page.evaluate(() => localStorage.getItem('lkjstr:custom-tabs')), library);
    } finally {
      await ctx.close();
    }
  }
  console.log('ok linked custom feeds and launcher');
}
