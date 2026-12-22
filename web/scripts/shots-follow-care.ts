// The Follow care tab's states (docs/design.md#follow-care) from the mock's fixture relays (src/engine/mock/follow-care.ts).
import type { Page } from 'playwright-core';

type Scene = (
  name: string,
  path: string,
  act: (page: Page) => Promise<void>,
  mock?: string,
) => Promise<void>;
type Launch = (word: string, kind: string) => (page: Page) => Promise<void>;

export async function followCareShots(
  scene: Scene,
  launch: Launch,
  lang: 'en' | 'ja',
): Promise<void> {
  const word = lang === 'ja' ? 'フォロー整理' : 'Follow care';
  const open = launch(word, 'follow-care');
  const tab = '.view[data-kind="follow-care"]:visible';
  const ask = (state: string, last?: string) => async (page: Page) => {
    await open(page);
    await page.locator(`${tab}[data-state="done"]`).waitFor();
    await page.locator(`${tab} [data-f="fc-ask"]`).click();
    await page.locator(`${tab}[data-state="${state}"] .fc-relay`).first().waitFor();
    if (last) await page.locator(`${tab} ${last}`).first().waitFor();
  };
  const person = '.fc-people > .person:not(.fc-wait)';
  await scene('follow-care', '/', async (page) => {
    await open(page);
    await page.locator(`${tab}[data-state="done"]`).waitFor();
  });
  await scene('follow-care-asking', '/', ask('asking'));
  await scene('follow-care-found', '/', ask('done', person));
  // A relay's newer list: no one is offered, and the sentence says why.
  await scene(
    'follow-care-newer',
    '/',
    ask('done', '.fc-lost .fc-say'),
    '{"live":false,"followCare":"newer"}',
  );
  // One press for everyone: the sentence that says how many came back.
  await scene('follow-care-again', '/', async (page) => {
    await ask('done', person)(page);
    await page.locator(`${tab} [data-f="fc-all"]`).click();
    await page.locator(`${tab} .fc-act .said`).waitFor({ timeout: 20_000 });
  });
  // More than six relays: only the copies that differ stand alone.
  await scene('follow-care-many', '/', ask('done', person), '{"live":false,"followCare":"many"}');
  // Past 32 people: the pager under the first page, scrolled into view.
  await scene(
    'follow-care-pages',
    '/',
    async (page) => {
      await ask('done', person)(page);
      await page.locator(`${tab} .fc-pager`).scrollIntoViewIfNeeded();
    },
    '{"live":false,"followCare":"many"}',
  );
  await scene(
    'follow-care-visitor',
    '/',
    async (page) => {
      await page.keyboard.press('Alt+Shift+N');
      await page.keyboard.type(word);
      await page.locator('.ncard > b').getByText(word, { exact: true }).first().click();
      await page.locator(`${tab}[data-state="signed-out"]`).waitFor();
    },
    '{"live":false,"accounts":"none"}',
  );
}
