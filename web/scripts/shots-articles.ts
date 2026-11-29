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

async function openWrite(page: Page): Promise<void> {
  await page.keyboard.press('Alt+Shift+N');
  await page.keyboard.type('Article');
  await page
    .locator('.ncard > b')
    .getByText(/^(Article|記事)$/)
    .first()
    .click();
  const view = page.locator('.view[data-kind="write"]:visible');
  await view.locator('.wtitle').waitFor();
  if (
    (await page.evaluate(() => innerWidth >= 900)) &&
    (await view.evaluate((el) => el.clientWidth < 900))
  ) {
    await page.keyboard.press('Alt+Shift+F');
    await page.waitForFunction(
      () => (document.querySelector('.view[data-kind="write"]')?.clientWidth ?? 0) >= 900,
    );
  }
}

async function typeArticle(page: Page): Promise<void> {
  const view = page.locator('.view[data-kind="write"]:visible');
  await view.locator('.wtitle').fill('A place for long writing');
  await view.locator('.wsummary').fill('Why lkjstr now reads and writes NIP-23 articles.');
  await view.locator('.wbody').fill(TEXT);
  await view.locator('.wtopics').fill('nostr writing');
  await view.locator('.wbody').focus();
  await view.locator('.wbody').evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await view.evaluate((el) => {
    el.scrollTop = 0;
  });
}

export async function writeShots(scene: Scene): Promise<void> {
  await scene('write-empty', '/', openWrite);
  await scene('write-typing', '/', async (page) => {
    await openWrite(page);
    await typeArticle(page);
    await page.locator('.view[data-kind="write"]:visible .wfmt').waitFor();
  });
  await scene('write-both', '/', async (page) => {
    await openWrite(page);
    await typeArticle(page);
    const view = page.locator('.view[data-kind="write"]:visible');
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
    const count = page.locator('.view[data-kind="write"]:visible .wcount');
    await count.getByText(/characters|字/).waitFor();
    await count.getByText(/Saved on this device|この端末/).waitFor();
    await count.scrollIntoViewIfNeeded();
  });
  await scene('write-preview', '/', async (page) => {
    await openWrite(page);
    await typeArticle(page);
    const view = page.locator('.view[data-kind="write"]:visible');
    await view.locator('.wmodes .chip').nth(1).click();
    await view.locator('.wpreview .aprose').waitFor();
  });
}
