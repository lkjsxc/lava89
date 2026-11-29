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

const TEXT = `## Why a quiet place

Long posts deserve **room**. A writer should see the page *as readers will*.

- Drafts stay on this device
- Publishing says each step

> Writing is thinking, slowed down.
`;

async function openWrite(page: Page): Promise<void> {
  await page.keyboard.press('Alt+Shift+N');
  await page.keyboard.type('Article');
  await page
    .locator('.ncard > b')
    .getByText(/^(Article|記事)$/)
    .first()
    .click();
  await page.locator('.view[data-kind="write"]:visible .wtitle').waitFor();
}

async function typeArticle(page: Page): Promise<void> {
  const view = page.locator('.view[data-kind="write"]:visible');
  await view.locator('.wtitle').fill('A place for long writing');
  await view.locator('.wsummary').fill('Why lkjstr now reads and writes NIP-23 articles.');
  await view.locator('.wbody').fill(TEXT);
  await view.locator('.wtopics').fill('nostr writing');
  await view.locator('.wbody').focus();
}

export async function writeShots(scene: Scene): Promise<void> {
  await scene('write-empty', '/', openWrite);
  await scene('write-typing', '/', async (page) => {
    await openWrite(page);
    await typeArticle(page);
    await page.locator('.view[data-kind="write"]:visible .wfmt').waitFor();
  });
  await scene('write-preview', '/', async (page) => {
    await openWrite(page);
    await typeArticle(page);
    const view = page.locator('.view[data-kind="write"]:visible');
    await view.locator('.wmodes .chip').nth(1).click();
    await view.locator('.wpreview .aprose').waitFor();
  });
}
