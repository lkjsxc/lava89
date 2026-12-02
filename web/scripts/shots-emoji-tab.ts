// The Custom emoji home: its New tab entry, Discover's three views (recent, by creator, following), a set's detail,
// Mine, and Create empty, filled, publishing and failed. Each scene checks what it is meant to prove on the mock
// engine's fixture sets. Pictures at images.test are served by the page itself, so nothing leaves the machine.
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';

export const EMOJI_TAB_SCENES = [
  'emoji-tab-new',
  'emoji-home-recent',
  'emoji-home-creators',
  'emoji-home-following',
  'emoji-home-detail',
  'emoji-home-lookup',
  'emoji-home-mine',
  'emoji-home-create',
  'emoji-home-filled',
  'emoji-home-publishing',
  'emoji-home-error',
] as const;
type Scene = (
  name: string,
  path: string,
  act: (page: Page) => Promise<void>,
  mock?: string,
) => Promise<void>;
const view = '.view[data-kind="emojis"]:visible';
const COLORS = ['#e8a33d', '#5b8def', '#4fb286', '#d9534f', '#9b6ad6'];
const picture = (i: number, glyph: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${COLORS[i % COLORS.length]}"/><text x="32" y="43" font-size="30" text-anchor="middle" fill="#fff" font-family="sans-serif">${glyph}</text></svg>`;

export async function emojiTabShots(
  scene: Scene,
  launch: (word: string, kind: string) => (page: Page) => Promise<void>,
  lang: 'en' | 'ja',
): Promise<void> {
  const word = lang === 'ja' ? 'カスタム絵文字' : 'Custom emoji';
  const open = async (page: Page): Promise<void> => {
    await page.route('https://images.test/**', (route) => {
      const n = Number(/(\d+)\.svg$/.exec(route.request().url())?.[1] ?? 0);
      return route.fulfill({ contentType: 'image/svg+xml', body: picture(n, '☺✿★♪☂'[n % 5]!) });
    });
    await launch(word, 'emojis')(page);
    await page.locator(`${view} .ecat-card`).first().waitFor();
  };
  const section = (page: Page, s: string) => page.locator(`${view} [data-section="${s}"]`).click();
  const mode = (page: Page, m: string) => page.locator(`${view} [data-mode="${m}"]`).click();
  const create = async (page: Page, n: number): Promise<void> => {
    await open(page);
    await section(page, 'create');
    await page
      .locator(`${view} [data-f="title"]`)
      .fill(lang === 'ja' ? 'ねこの気持ち' : 'Cat moods');
    await page
      .locator(`${view} [data-f="about"]`)
      .fill(lang === 'ja' ? 'リアクション用のねこ。' : 'Cats for reactions.');
    const codes = ['happy', 'sleepy', 'love', 'grumpy', 'party'];
    for (let i = 0; i < n; i++) {
      await page.locator(`${view} [data-f="address"]`).click();
      const row = page.locator(`${view} .emk-item`).nth(i);
      await row.locator('[data-f="code"]').fill(`cat_${codes[i]}`);
      await row.locator('[data-f="url"]').fill(`https://images.test/cat-${i}.svg`);
    }
    if (n) await page.locator(`${view} .emk-item [data-f="cover"]`).first().click();
  };
  await scene('emoji-tab-new', '/', async (page) => {
    await page.keyboard.press('Alt+Shift+N');
    await page.keyboard.type(word);
    await page.locator('.ncard > b').getByText(word, { exact: true }).first().waitFor();
  });
  await scene('emoji-home-recent', '/', async (page) => {
    await open(page);
    assert.equal(await page.locator(`${view} .ecat-card`).count(), 5, 'own, followed and other');
    assert.equal(await page.locator(`${view} .ecat-chip`).count(), 2, 'two sets are marked saved');
  });
  await scene('emoji-home-creators', '/', async (page) => {
    await open(page);
    await mode(page, 'creators');
    assert.equal(await page.locator(`${view} [data-f="creator"]`).count(), 3, 'three creators');
  });
  await scene('emoji-home-following', '/', async (page) => {
    await open(page);
    await mode(page, 'following');
    await page.waitForFunction(
      () => document.querySelectorAll('.view[data-kind="emojis"] .ecat-card').length === 2,
    );
  });
  await scene('emoji-home-detail', '/', async (page) => {
    await open(page);
    await page.locator(`${view} .ecat-card`, { hasText: 'Cats' }).first().click();
    await page.locator(`${view} .ecat-cell`).first().waitFor();
    assert.equal(await page.locator(`${view} .ecat-cell`).count(), 2, 'cat-wave and cat-sleep');
  });
  await scene('emoji-home-lookup', '/', async (page) => {
    await open(page);
    await page.locator(`${view} input[type="search"]`).fill(`30030:${'0'.repeat(64)}:missing`);
    await page.locator(`${view} .fstate`).waitFor();
    assert.equal(await page.locator(`${view} .ecat-card`).count(), 0, 'nothing is invented');
  });
  await scene('emoji-home-mine', '/', async (page) => {
    await open(page);
    await section(page, 'mine');
    await page.locator(`${view} .ecat-single`).first().waitFor();
    assert.ok(
      (await page.locator(`${view} [data-f="edit"]`).count()) >= 2,
      'own sets can be edited',
    );
  });
  await scene('emoji-home-create', '/', async (page) => {
    await open(page);
    await section(page, 'create');
    assert.ok(await page.locator(`${view} [data-f="publish"]`).isDisabled(), 'needs a title');
  });
  await scene('emoji-home-filled', '/', async (page) => {
    await create(page, 4);
    assert.ok(await page.locator(`${view} [data-f="publish"]`).isEnabled(), 'ready to publish');
    assert.equal(await page.locator(`${view} .emk-preview .ecat-cell`).count(), 4);
  });
  // The mock's relays answer a set whose title holds `when` a minute late, so the capture shows the write in flight.
  const slow = JSON.stringify({
    live: false,
    slow: { when: lang === 'ja' ? '気持ち' : 'moods', relays: 60_000 },
  });
  await scene(
    'emoji-home-publishing',
    '/',
    async (page) => {
      await create(page, 3);
      await page.locator(`${view} [data-f="publish"]`).click();
      await page
        .locator(`${view} .emk-step`, { hasText: /Sending|送信/ })
        .first()
        .waitFor();
      assert.ok(
        await page.locator(`${view} [data-f="publish"]`).isDisabled(),
        'one write at a time',
      );
    },
    slow,
  );
  await scene('emoji-home-error', '/', async (page) => {
    await create(page, 2);
    const svg = Buffer.from(picture(3, '!'));
    await page
      .locator(`${view} .emk input[type="file"]`)
      .setInputFiles({ name: 'cat-fail.svg', mimeType: 'image/svg+xml', buffer: svg });
    await page.locator(`${view} .emk-note.error`).waitFor();
    await page.locator(`${view} .emk-item [data-f="code"]`).nth(1).fill('cat_happy');
    assert.ok(await page.locator(`${view} [data-f="publish"]`).isDisabled(), 'refused locally');
  });
}
