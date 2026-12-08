// Posting while signing or the relays are slow (the owner, 2026-11-20: rare, but it must not show). A post is pending
// at once and looks the same whether it signs in a moment or seconds later; the field is free throughout; two posts
// in flight keep their own counts; a reload keeps what was not confirmed, truthfully; a refusal keeps its text with
// Retry and Edit. With reaction grace enabled, a like still offers Undo. The mock's `slow` outlier is the fixture.
import type { Page } from 'playwright-core';

type Check = (name: string, ok: boolean, detail?: unknown) => void;
type Open = (given: Record<string, unknown>) => Promise<Page>;

const COMPOSE = '.view[data-kind="compose"]';
const HOME = '.view[data-kind="home"]';
/** The first Home entries: kind, time slot, height, top, text. */
const top = (page: Page) =>
  page.locator(`${HOME} article`).evaluateAll((els) =>
    els.slice(0, 3).map((e) => {
      const r = e.getBoundingClientRect();
      return {
        draft: e.classList.contains('home-draft'),
        pending: e.classList.contains('pending'),
        time: e.querySelector('time')?.textContent ?? '',
        h: Math.round(r.height),
        y: Math.round(r.top),
        text: e.querySelector('.text')?.textContent?.trim() ?? '',
      };
    }),
  );
const says = async (page: Page, sel: string): Promise<string> =>
  (await page.locator(sel).innerText()).toLowerCase();

export async function pendingChecks(open: Open, check: Check): Promise<void> {
  const page = await open({
    fresh: true,
    migration: 'owner-audit-1',
    'layout:main': {
      type: 'split',
      id: 'pending',
      dir: 'row',
      sizes: [0.65, 0.35],
      children: [
        { type: 'pane', id: 'reader', tabs: ['home', 'docs'], active: 'home' },
        { type: 'pane', id: 'writer', tabs: ['compose'], active: 'compose' },
      ],
    },
    mock: { live: false, slow: { when: 'outlier', sign: 5000, relays: 3000 } },
    settings: { reactionGrace: true },
  });
  const field = page.locator(`${COMPOSE} textarea`);
  const show = (kind: 'home' | 'docs') =>
    page.locator(`.tab[data-view="${kind}"] > .tab-pick`).click();
  const post = async (text: string): Promise<void> => {
    await field.fill(text);
    await field.press('Control+Enter');
  };
  await post('An ordinary note before');
  await page.waitForTimeout(200);
  await post('The rare outlier, slow to sign and to deliver');
  check(
    'pending: the field is free and keeps the caret the moment Post is pressed',
    (await field.inputValue()) === '' &&
      (await field.evaluate((el) => el === document.activeElement)),
  );
  await post('An ordinary note after, posted meanwhile');
  const outlier = { hasText: 'The rare outlier, slow to sign and to deliver' };
  check(
    'pending: the visible Home owns the unsigned draft',
    (await page.locator(`${COMPOSE} .cdraft[data-phase=signing]`).filter(outlier).count()) === 0 &&
      (await page.locator(`${HOME} .home-draft`).filter(outlier).count()) === 1,
  );
  const composerSaysSigning = (await says(page, COMPOSE)).includes('signing');
  await page.waitForTimeout(800);
  const signing = await top(page);
  const [slow, after] = signing;
  check(
    'pending: the unsigned outlier shows the Posting mark at the height of a signed note',
    Boolean(slow?.draft && after && !after.draft) &&
      slow?.time === 'posting…' &&
      Math.abs((slow?.h ?? 0) - (after?.h ?? 0)) <= 1,
    signing,
  );
  check(
    'pending: nothing says signing, in Home or in the composer',
    !(await says(page, HOME)).includes('signing') && !composerSaysSigning,
  );
  // Like a note while the outlier is still out, with reaction grace enabled for this case.
  const liked = await page
    .locator(`${HOME} .note:not(.home-draft) .act.a-heart`)
    .evaluateAll((els) => els.findIndex((el) => !el.classList.contains('on')));
  const heart = page.locator(`${HOME} .note:not(.home-draft) .act.a-heart`).nth(liked);
  await heart.click();
  const undo = page.locator('.toast.undo', { hasText: 'Reacted ❤️' });
  check(
    'pending: a like shows its pressed state and Undo while a post is slow',
    (await heart.evaluate((el) => el.classList.contains('on'))) && (await undo.isVisible()),
  );
  await undo.getByRole('button', { name: 'Undo', exact: true }).click();
  check(
    'pending: Undo takes the like back',
    !(await heart.evaluate((el) => el.classList.contains('on'))),
  );
  // Signed: the verified note takes the draft's place without moving it; still sending while the relays are slow.
  await page.waitForSelector(`${HOME} .home-draft`, { state: 'detached', timeout: 8000 });
  const signed = (await top(page))[0];
  check(
    'pending: once signed, the outlier stays where it was, still sending',
    signed?.text === slow?.text &&
      signed?.time === 'sending…' &&
      Math.abs((signed?.y ?? 0) - (slow?.y ?? 0)) <= 1 &&
      Math.abs((signed?.h ?? 0) - (slow?.h ?? 0)) <= 1,
    [slow, signed],
  );
  await show('docs');
  const outbox = await page.locator(`${COMPOSE} .outbox`).innerText();
  check(
    'pending: two posts in flight each keep their own count',
    outbox.includes('The rare outlier') &&
      !outbox.includes('An ordinary note after') &&
      /Sending… 0 of 4 relays have it/.test(outbox),
    outbox,
  );
  await page.waitForFunction(
    (sel) => !document.querySelector(sel)?.textContent?.includes('The rare outlier'),
    `${COMPOSE} .outbox`,
    { timeout: 8000 },
  );
  await show('home');
  const dated = page
    .locator(`${HOME} [data-note]:not([data-send])`)
    .filter({ hasText: 'The rare outlier, slow to sign and to deliver' });
  await dated.waitFor();
  check(
    'pending: confirmed, the older outlier reads as an ordinary note',
    (await dated.locator('time').innerText()) !== 'sending…',
  );

  await show('docs');
  // The status line follows the latest post. Observe the first OK before subsequent relay answers replace it.
  await page.locator(`${COMPOSE} [role=status]`).evaluate((status) => {
    const previous = status.querySelector<HTMLElement>('.csend')?.dataset.event;
    const observer = new MutationObserver(() => {
      const sent = status.querySelector<HTMLElement>(
        '.csend[data-phase=sent][data-ok="1"][data-all="4"]',
      );
      if (!sent || sent.dataset.event === previous) return;
      (status as HTMLElement).dataset.firstAcceptance = sent.dataset.event ?? '';
      observer.disconnect();
    });
    observer.observe(status, { childList: true });
  });
  await post('A note with early relay acceptance');
  await page.locator(`${COMPOSE} [role=status][data-first-acceptance]`).waitFor();
  check('pending: Sent begins at one acceptance while slow relays still answer', true);
  const sent = page.locator(`${COMPOSE} .csend[data-phase=sent]`);

  // A reload while a post is unsigned and the next is being typed: both are there, and Retry sends it.
  await post('Another outlier, closed before it was signed');
  await field.fill('the next note, half typed');
  await page.waitForTimeout(400);
  await page.reload();
  const retained = page
    .locator(`${COMPOSE} .outbox .cdraft`)
    .filter({ hasText: 'Another outlier, closed before it was signed' });
  const retry = retained.getByRole('button', { name: 'Retry', exact: true });
  // The retained row can render before the engine confirms there is no signed checkpoint.
  await retry.waitFor();
  const kept = await retained.innerText();
  const typed = await field.inputValue();
  check(
    'pending: after a reload the unsent post waits with Retry, and the field keeps its text',
    kept.includes('Not sent. The draft is kept here; press Retry to send it.') &&
      typed === 'the next note, half typed',
    { kept, typed },
  );
  await retry.click();
  await page.waitForFunction(
    (sel) => !document.querySelector(sel)?.textContent?.includes('Another outlier'),
    `${COMPOSE} .outbox`,
    { timeout: 15000 },
  );
  check(
    'pending: the retried post goes out',
    (await field.inputValue()) === 'the next note, half typed',
  );

  // Refused by the relays: the text stays with Retry, Edit and Remove; Edit keeps what is being typed.
  await field.fill('free airdrop');
  await field.press('Control+Enter');
  await field.fill('kept while editing the refused one');
  await page.locator(`${COMPOSE} .outbox .error`).waitFor();
  check(
    'pending: a refused post says why and keeps its text',
    (await page.locator(`${COMPOSE} .outbox`).innerText()).includes('free airdrop') &&
      (await page.locator(`${COMPOSE} .outbox .error`).innerText()).includes('Refused'),
  );
  await page.locator(COMPOSE).getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('.menu button').first().click();
  check(
    'pending: Edit with text in the field keeps both drafts',
    (await field.inputValue()) === 'free airdrop' &&
      (await page.locator(`${COMPOSE} .outbox`).innerText()).includes(
        'kept while editing the refused one',
      ),
  );
  await post('An unanswered note');
  const unanswered = page.locator(`${COMPOSE} .cdraft[data-phase=retrying]`);
  await unanswered.waitFor();
  check(
    'pending: without an OK the signed draft retries quietly and can be discarded',
    (await unanswered.innerText()).includes('Retrying… (attempt 1)') &&
      (await unanswered.getByRole('button', { name: 'Retry', exact: true }).count()) === 0 &&
      (await unanswered.getByRole('button', { name: 'Remove', exact: true }).isEnabled()) &&
      (await sent.count()) === 0,
  );
  await show('home');
  await page
    .locator(`${HOME} .note`, { hasText: 'An unanswered note' })
    .locator('.post-recovery[data-phase=retrying]')
    .waitFor();
  await page.context().close();

  const extension = await open({
    fresh: true,
    mock: { live: false, slow: { when: 'extension fixture', sign: 13000, relays: 0 } },
  });
  await extension.locator(`${COMPOSE} .cwho`).click();
  const option = extension.locator('.menu button').nth(1);
  const name = await option.innerText();
  await option.click();
  await extension.locator(`${COMPOSE} .cwho`).filter({ hasText: name.trim() }).waitFor();
  await extension.evaluate(() => {
    (window as { nostr?: unknown }).nostr = {
      signEvent: (event: unknown) =>
        new Promise((resolve) => setTimeout(() => resolve(event), 13000)),
    };
  });
  const entry = extension.locator(`${COMPOSE} textarea`);
  await entry.fill('A slow extension fixture');
  await entry.press('Control+Enter');
  const draft = extension.locator(
    `${COMPOSE} .cdraft[data-phase=signing]:visible, ${HOME} .home-draft[data-phase=signing]:visible`,
  );
  await draft
    .getByText('Waiting for your extension. Approve there to send.', { exact: true })
    .waitFor({ timeout: 3000 });
  check(
    'pending: an unanswered extension request names approval after one second',
    (await draft.isVisible()) &&
      (await draft.getByRole('button', { name: 'Cancel', exact: true }).isEnabled()),
  );
  await extension.context().close();
}
