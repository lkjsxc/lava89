// NIP-23 article scenes (docs/articles.md): the card in a profile, the article page, the Write tab.
import type { Page } from 'playwright-core';

type Scene = (name: string, path: string, act: (page: Page) => Promise<void>) => Promise<void>;

const card = (page: Page) =>
  page.locator('.view[data-kind="profile"]:visible .acard').filter({ hasText: 'Morning walks' });

export async function articleShots(scene: Scene): Promise<void> {
  await scene('article-card', '/p/aoi', async (page) => {
    await card(page).first().waitFor();
    await card(page).first().scrollIntoViewIfNeeded();
  });
  await scene('article-view', '/p/aoi', async (page) => {
    await card(page).first().locator('.atitle').click();
    await page.locator('.view[data-kind="thread"]:visible .apage .aprose').waitFor();
  });
  await scene('article-view-end', '/p/aoi', async (page) => {
    await card(page).first().locator('.atitle').click();
    const table = page.locator('.view[data-kind="thread"]:visible .apage .atable');
    await table.waitFor();
    await table.scrollIntoViewIfNeeded();
  });
  const kinds = (page: Page) => page.locator('.view[data-kind="profile"]:visible .pkinds');
  await scene('pkinds-start', '/p/aoi', async (page) => {
    await kinds(page).waitFor();
  });
  await scene('pkinds-end', '/p/aoi', async (page) => {
    await kinds(page).evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
  });
  await writeShots(scene);
}

const TEXT = `## Why a quiet place / 静かな場所

Long posts deserve **room**. A writer should see the page *as readers will*.
日本語の長文でも、**強調** と _斜体_ の位置が変わりません。
~~Old text~~, \`inline code\`, [a link](https://example.org), https://example.org/a/long/path/to/an/article, nostr:npub1example.

- Drafts stay on this device
- [x] Draft ready
- [ ] Review
1. First step
2. Second step

> Writing is thinking, slowed down.
> 書くことは考えること。

### Implementation / 実装

\`\`\`ts
const article = "Markdown";
console.log(article);
\`\`\`

| Tool | Purpose |
| --- | --- |
| Write | Source |
| Preview | Read |

---

![A picture](https://example.org/picture.png)

<div>Literal HTML</div>

### The next paragraph

A writer can keep a very long article without losing the reading place.
`;

async function openArticles(page: Page): Promise<void> {
  await page.keyboard.press('Alt+Shift+N');
  await page.keyboard.type('Articles');
  await page
    .locator('.ncard > b')
    .getByText(/^(Articles|記事)$/)
    .first()
    .click();
  await page.locator('.view[data-kind="articles"]:visible .hub-header .btn').waitFor();
}

/** Articles home, then its Write button. */
async function openWrite(page: Page): Promise<void> {
  await openArticles(page);
  const view = page.locator('.view[data-kind="articles"]:visible');
  await view.locator('.hub-header .btn').click();
  await view.locator('.wtitle').waitFor();
  if (
    (await page.evaluate(() => innerWidth >= 900)) &&
    (await view.evaluate((el) => el.clientWidth < 900))
  ) {
    await page.keyboard.press('Alt+Shift+F');
    await page.waitForFunction(
      () => (document.querySelector('.view[data-kind="articles"]')?.clientWidth ?? 0) >= 900,
    );
  }
}

async function typeArticle(page: Page): Promise<void> {
  const view = page.locator('.view[data-kind="articles"]:visible');
  await view.locator('.wtitle').fill('A place for long writing');
  await view.locator('.wsummary').fill('Why lava89 now reads and writes NIP-23 articles.');
  await view.locator('.wbody').fill(TEXT);
  await view.locator('.wtopics').fill('nostr writing');
  await view.locator('.wbody').focus();
  await view.locator('.wbody').evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await view.evaluate((el) => {
    el.scrollTop = 0;
  });
}

export async function writeShots(scene: Scene): Promise<void> {
  await scene('articles-home', '/', openArticles);
  await scene('articles-followed-page2', '/', async (page) => {
    await openArticles(page);
    const view = page.locator('.view[data-kind="articles"]:visible');
    const cards = view.locator('.ahome-body > .list .acard');
    await cards.first().waitFor();
    for (let i = 0; i < 12 && (await cards.count()) <= 60; i++) {
      await view.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await page.waitForTimeout(250);
    }
    await view.locator('.ahome-body > .list .acard').nth(60).scrollIntoViewIfNeeded();
  });
  await scene('articles-yours', '/', async (page) => {
    await openArticles(page);
    const view = page.locator('.view[data-kind="articles"]:visible');
    await view.locator('[data-section="yours"]').click();
    await view.locator('.ahome-body > .list .acard').first().waitFor();
  });
  await scene('articles-home-drafts', '/', async (page) => {
    await openWrite(page);
    await typeArticle(page);
    const view = page.locator('.view[data-kind="articles"]:visible');
    await view.locator('.wback').click();
    await view.locator('[data-section="yours"]').click();
    await view.locator('.wdraft').first().waitFor();
  });
  await scene('articles-write-back', '/', async (page) => {
    await openWrite(page);
    await typeArticle(page);
    const view = page.locator('.view[data-kind="articles"]:visible');
    await view.locator('.wback').click();
    await view.locator('[data-section="yours"]').click();
    await view.locator('.wdraft-open').first().click();
    await view.locator('.wtitle').waitFor();
  });
  await scene('write-empty', '/', openWrite);
  await scene('write-typing', '/', async (page) => {
    await openWrite(page);
    await typeArticle(page);
    await page.locator('.view[data-kind="articles"]:visible .wfmt').waitFor();
  });
  await scene('write-both', '/', async (page) => {
    await openWrite(page);
    await typeArticle(page);
    const view = page.locator('.view[data-kind="articles"]:visible');
    if ((await view.locator('.wmodes .chip').count()) === 3) {
      await view.locator('.write[data-mode="both"]').waitFor();
      await view.locator('.wpreview .aprose').waitFor();
      await view.locator('.wbody').evaluate((el: HTMLTextAreaElement) => {
        const at = el.value.indexOf('### Implementation');
        el.setSelectionRange(at, at);
      });
      await view
        .locator('.wsource-line')
        .filter({ hasText: 'Implementation / 実装' })
        .scrollIntoViewIfNeeded();
      await view.locator('.wbody').press('ArrowRight');
    }
  });
  await scene('write-count', '/', async (page) => {
    await openWrite(page);
    await typeArticle(page);
    const count = page.locator('.view[data-kind="articles"]:visible .wcount');
    await count.getByText(/characters|字/).waitFor();
    await count.getByText(/Saved on this device|この端末/).waitFor();
    await count.scrollIntoViewIfNeeded();
  });
  await scene('write-preview', '/', async (page) => {
    await openWrite(page);
    await typeArticle(page);
    const view = page.locator('.view[data-kind="articles"]:visible');
    await view.locator('.wmodes .chip').nth(1).click();
    await view.locator('.wpreview .aprose').waitFor();
  });
}
