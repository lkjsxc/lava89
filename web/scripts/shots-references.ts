// Posts named in an article (docs/design.md, Embedded posts): a post alone on its line, one in a sentence, an
// article address, a loading and an unavailable one, five in a row. Each capture also checks what it proves.
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import type { Scene } from './shots-emoji.ts';

const PAGE = '.view[data-kind="thread"]:visible .apage';

async function shape(page: Page): Promise<void> {
  const prose = page.locator(`${PAGE} .aprose`);
  await prose.waitFor();
  await page.locator(`${PAGE} .refcards .quote`).first().waitFor();
  const facts = await page.locator(PAGE).evaluate((root) => {
    const cards = [...root.querySelectorAll('.refcards .quote')] as HTMLElement[];
    const wait = root.querySelector('.refcards .quote.qloading') as HTMLElement | null;
    const small = Math.min(
      ...cards
        .filter((c) => c.querySelector('.qtext') && !c.classList.contains('qloading'))
        .map((c) => c.getBoundingClientRect().height),
    );
    const el = document.documentElement;
    return {
      labels: root.textContent?.match(/(?:投稿|Note|Post) · /g) ?? [],
      cards: cards.length,
      gone: root.querySelectorAll('.refgone').length,
      goneName: root.querySelector('.refgone')?.getAttribute('aria-label') ?? '',
      more: root.querySelector('.refmore')?.textContent ?? '',
      inline: [...root.querySelectorAll('p .lnk')].map((a) => a.textContent ?? ''),
      overflow: Math.max(el.scrollWidth - el.clientWidth, root.scrollWidth - root.clientWidth),
      loading: wait?.getBoundingClientRect().height ?? 0,
      settled: small,
    };
  });
  assert.deepEqual(facts.labels, [], 'no "Note ·" label remains for a resolved reference');
  assert.equal(facts.overflow <= 0, true, `horizontal overflow ${facts.overflow}`);
  assert.equal(facts.gone, 1, 'one unavailable line');
  assert.match(
    facts.goneName,
    /(?:Note|投稿) · /,
    'the old full label stays as the accessible name',
  );
  assert.equal(facts.inline.length, 1, 'one in-sentence link');
  assert.match(facts.inline[0] ?? '', /: /, 'the link says who and the first words');
  assert.match(facts.more, /2/, 'the fifth is counted, not drawn');
  // standalone (1) + after the sentence (1) + address (1) + loading (1) + three of five
  assert.equal(facts.cards, 7);
  // A card can only grow from its placeholder: nothing under it moves up.
  assert.equal(
    facts.loading > 0 && facts.loading <= facts.settled + 4,
    true,
    `placeholder ${facts.loading}px against the smallest settled card ${facts.settled}px`,
  );
}

export async function referenceShots(scene: Scene): Promise<void> {
  const open = async (page: Page): Promise<void> => {
    const card = page
      .locator('.view[data-kind="profile"]:visible .acard')
      .filter({ hasText: 'Posts I keep' })
      .first();
    await card.locator('.atitle').click();
    await shape(page);
  };
  await scene('refs-article', '/p/aoi', open);
  await scene('refs-bound', '/p/aoi', async (page) => {
    await open(page);
    await page.locator(`${PAGE} .refmore`).scrollIntoViewIfNeeded();
    await page.locator(`${PAGE} .refcards`).last().scrollIntoViewIfNeeded();
  });
  await scene('refs-more', '/p/aoi', async (page) => {
    await open(page);
    await page.locator(`${PAGE} .refmore`).click();
    assert.equal(await page.locator(`${PAGE} .refmore`).count(), 0);
    await page.locator(`${PAGE} .refmore`).first().waitFor({ state: 'detached' });
    await page.locator(`${PAGE} .refcards .quote`).last().scrollIntoViewIfNeeded();
  });
  await scene('refs-open', '/p/aoi', async (page) => {
    await open(page);
    await page.locator(`${PAGE} .refcards .quote`).first().click();
    // The post opens as its own tab, in front of the article.
    await page.locator(PAGE).waitFor({ state: 'hidden' });
  });
}
