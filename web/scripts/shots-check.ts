// The Check tab's states (docs/design.md#check-tab) from the mock's fixture names (src/engine/mock/check.ts).
import type { Page } from 'playwright-core';
import { PEOPLE } from '../src/engine/mock/people.ts';
import { idOf } from '../src/engine/mock/world.ts';

type Scene = (
  name: string,
  path: string,
  act: (page: Page) => Promise<void>,
  mock?: string,
) => Promise<void>;
type Launch = (word: string, kind: string) => (page: Page) => Promise<void>;

export async function checkShots(scene: Scene, launch: Launch, lang: 'en' | 'ja'): Promise<void> {
  const open = launch(lang === 'ja' ? '確認' : 'Check', 'check');
  const tab = '.view[data-kind="check"]:visible';
  const ask =
    (text: string, kind?: string, wait = '.check-card:not(.pending)') =>
    async (page: Page) => {
      await open(page);
      if (kind) await page.locator(`${tab} .pkind[data-section="${kind}"]`).click();
      await page.locator(`${tab} .check-field`).fill(text);
      await page.locator(`${tab} .check-go`).click();
      await page.locator(`${tab} ${wait}`).waitFor();
    };
  await scene('check', '/', async (page) => {
    await open(page);
    await page.locator(`${tab} .check-field`).fill('aoi@example.jp');
  });
  await scene('check-name', '/', ask('aoi@example.jp'));
  await scene(
    'check-mismatch',
    '/',
    ask(PEOPLE.find((p) => !p.author.verified && p.author.nip05)?.author.nip05 ?? ''),
  );
  await scene('check-blocked', '/', ask('bob@blocked.example'));
  await scene('check-pending', '/', ask('slow@slow.example', undefined, '.check-card.pending'));
  await scene('check-lightning', '/', ask('kenji@wallet.example', 'lightning'));
  await scene('check-post', '/', ask(idOf(1), 'post'));
  await scene('check-person', '/', ask(PEOPLE[2]?.author.npub ?? ''));
  await scene('check-missing', '/', ask('f'.repeat(64), 'post'));
  await scene('check-secret', '/', async (page) => {
    await open(page);
    await page.locator(`${tab} .check-field`).fill('nsec1example');
  });
  await scene(
    'check-visitor',
    '/',
    async (page) => {
      await page.keyboard.press('Alt+Shift+N');
      await page.keyboard.type(lang === 'ja' ? '確認' : 'Check');
      await page
        .locator('.ncard > b')
        .getByText(lang === 'ja' ? '確認' : 'Check', { exact: true })
        .first()
        .click();
      await page.waitForSelector(`${tab} .check-out`);
    },
    '{"live":false,"accounts":"none"}',
  );
}
