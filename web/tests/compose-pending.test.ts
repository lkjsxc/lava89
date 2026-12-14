// A post is pending at once and stays one steady state, however long signing takes; a second post while the first
// is unsettled leaves the first's counts current; a failure keeps the draft with Retry and leaves the field alone.
import { afterEach, expect, it, vi } from 'vitest';
import type { ActResult, ActWatch } from '../src/engine/client.ts';
import { createNoteOutbox } from '../src/engine/client-note-outbox.ts';
import type { Action, Delivery } from '../src/engine/protocol.ts';
import { setLang, t } from '../src/shared/i18n.ts';
import { loadViewState, saveViewState } from '../src/shared/view-state.ts';
import { mountCompose } from '../src/views/compose.ts';
import type { ComposeState } from '../src/views/compose-draft.ts';
import { mountHomeDrafts } from '../src/views/home-drafts.ts';
import { forgetSends, sendLogs } from '../src/views/post-timing.ts';
import { note } from './public-snapshots-support.ts';
import { setup } from './wishes-support.ts';

afterEach(() => {
  setLang('en');
  localStorage.clear();
  document.body.replaceChildren();
});
let composerSerial = 0;

/** A composer whose sends wait until the test answers them, one by one. */
function composer(noteOutbox?: ReturnType<typeof createNoteOutbox>, state?: ComposeState) {
  const x = setup();
  const pubkey = (++composerSerial).toString(16).padStart(64, '0');
  const accounts = x.engine.accounts.get().accounts.map((account) => ({
    ...account,
    author: { ...account.author, pubkey },
  }));
  x.engine.accounts.set({ active: pubkey, accounts });
  x.engine.me = () => pubkey;
  Object.assign(x.engine, { noteOutbox });
  if (state) saveViewState(x.env.instance, state);
  const sends: { action: Action; watch: ActWatch; done(r: Partial<ActResult>): void }[] = [];
  x.engine.act = vi.fn<(action: Action, watch?: ActWatch) => Promise<ActResult>>(
    (action, watch) =>
      new Promise((resolve) =>
        sends.push({
          action,
          watch: watch ?? {},
          done: (r) => resolve({ t: 'result', req: 'r', ok: true, ...r }),
        }),
      ),
  );
  const off = mountCompose(x.el, x.env);
  const field = x.el.querySelector('textarea') as HTMLTextAreaElement;
  const post = (text: string): void => {
    field.value = text;
    field.dispatchEvent(new Event('input'));
    (x.el.querySelector('.primary') as HTMLButtonElement).click();
  };
  const rows = (): string[] =>
    [...x.el.querySelectorAll<HTMLElement>('.outbox .cdraft')].map((r) => r.textContent ?? '');
  return { ...x, off, field, post, sends, rows };
}
const relays = (...states: Delivery['state'][]): Delivery[] =>
  states.map((state, i) => ({ url: `wss://r${i}.test/`, state }));
it('frees the field at once and takes a second post while the first is still signing', async () => {
  const c = composer();
  c.post('first, slow to sign');
  expect(c.field.value).toBe('');
  c.post('second');
  await vi.waitFor(() => expect(c.sends).toHaveLength(2));
  expect(c.rows()).toHaveLength(2);
  const text = c.el.querySelector('.outbox')?.textContent ?? '';
  expect(text).toContain('first, slow to sign');
  expect(text).toContain('second');
  expect(text.toLowerCase()).not.toContain('signing');
});

it('keeps the first post counted while a later one is sent', async () => {
  const c = composer();
  c.post('first');
  c.post('second');
  await vi.waitFor(() => expect(c.sends).toHaveLength(2));
  const [first, second] = c.sends;
  second?.watch.delivery?.(relays('pending', 'pending'));
  first?.watch.delivery?.(relays('ok', 'pending'));
  const outbox = c.el.querySelector('.outbox')?.textContent ?? '';
  expect(outbox).toContain('Sent · 1 of 2 relays have it');
  // The composer's own result line follows the latest post only.
  expect(c.el.querySelector('[role="status"]')?.textContent).toContain('0 of 2');
  first?.done({ ok: true, delivery: relays('ok', 'pending') });
  await vi.waitFor(() => expect(c.el.querySelector('.outbox')?.textContent).not.toContain('first'));
  expect(c.el.querySelector('.outbox')?.textContent).toContain('second');
});

it('keeps Sent when the outbox settles before the action result and late relay updates', async () => {
  const outbox = createNoteOutbox({ post() {}, listen() {}, close() {} });
  const c = composer(outbox);
  try {
    c.post('delivery arrives in two orders');
    await vi.waitFor(() => expect(c.sends).toHaveLength(1));
    const { action, done, watch } = c.sends[0]!;
    if (action.a !== 'publish' || action.what.k !== 'note' || !action.what.noteKey)
      throw new Error('missing note key');
    const key = action.what.noteKey;
    const id = 'd'.repeat(64);
    const first = relays('ok', 'pending');
    watch.signed?.(id);
    outbox.receive({
      t: 'note.outbox',
      account: action.as,
      keys: [key],
      statuses: [
        { key, account: action.as, id, phase: 'sent', attempts: 1, delivery: first },
        {
          key,
          account: 'c'.repeat(64),
          id: 'e'.repeat(64),
          phase: 'retrying',
          attempts: 1,
          delivery: [],
        },
      ],
    });
    expect(c.rows()).toHaveLength(0);
    done({ ok: true, id, delivery: first });
    await Promise.resolve();
    watch.delivery?.(relays('ok', 'ok'));
    expect(c.el.querySelector('.csend')?.getAttribute('data-phase')).toBe('sent');
    expect(c.el.querySelector('.csend')?.textContent).toContain('Sent · 2 of 2');
  } finally {
    c.off();
    outbox.dispose();
  }
});

it('a refused post keeps its text with Retry, and Retry does not touch what is being typed', async () => {
  const c = composer();
  c.post('refused one');
  await vi.waitFor(() => expect(c.sends).toHaveLength(1));
  c.field.value = 'typing the next one';
  c.field.dispatchEvent(new Event('input'));
  c.sends[0]?.done({ ok: false, error: { code: 'rejected', message: 'spam filter' } });
  await vi.waitFor(() =>
    expect(c.el.querySelector('.outbox')?.textContent).toContain(
      'Not sent. A relay refused it. (spam filter)',
    ),
  );
  const retry = [...c.el.querySelectorAll<HTMLButtonElement>('.outbox button')].find(
    (b) => b.textContent === 'Retry',
  );
  expect(retry?.disabled).toBe(false);
  retry?.click();
  await vi.waitFor(() => expect(c.sends).toHaveLength(2));
  expect(c.sends[1]?.action).toMatchObject({ what: { draft: { text: 'refused one' } } });
  expect(c.field.value).toBe('typing the next one');
});

it('a failed checkpoint preserves the complete draft for a fresh attempt', async () => {
  const outbox = createNoteOutbox({ post() {}, listen() {}, close() {} });
  const context = {
    replyTo: 'a'.repeat(64),
    quote: 'b'.repeat(64),
    media: [{ url: 'https://media.test/photo.png', mime: 'image/png', type: 'image' as const }],
  };
  const c = composer(outbox, context);
  try {
    c.post('preserve this reply');
    const first = c.sends[0]!;
    first.done({ ok: false, error: { code: 'internal' } });
    await vi.waitFor(() => expect(c.rows().join()).toContain(t('error.internal')));
    const saved = loadViewState(`${c.env.instance}:outbox`);
    const draft = { ...context, text: 'preserve this reply' };
    expect(saved).toMatchObject({ drafts: [{ draft }] });
    const retry = [...c.el.querySelectorAll('button')].find((b) => b.textContent === 'Retry');
    expect(retry?.disabled).toBe(false);
    retry?.click();
    expect(c.sends[1]?.action).toMatchObject({ what: { draft } });
    expect(c.sends[1]?.action).toEqual(first.action);
    c.sends[1]?.done({ ok: true, delivery: relays('ok') });
    await vi.waitFor(() => expect(c.rows()).toHaveLength(0));
  } finally {
    c.off();
    outbox.dispose();
  }
});

it('moves the pending draft below the editor when Home hides and follows the exact signed id', async () => {
  const c = composer();
  const homeVisible = setup().visible;
  const home = mountHomeDrafts({ ...c.env, visible: homeVisible });
  const off = home.watch(() => home.draw([]));
  const secondVisible = setup().visible;
  const secondHome = mountHomeDrafts({ ...c.env, visible: secondVisible });
  const offSecond = secondHome.watch(() => secondHome.draw([]));
  c.post('slow to sign');
  await vi.waitFor(() => expect(c.sends).toHaveLength(1));
  expect(c.rows()).toHaveLength(0);
  expect(home.el.querySelector('.home-draft')).not.toBeNull();
  expect(secondHome.el.querySelector('.home-draft')).toBeNull();
  homeVisible.set(false);
  expect(secondHome.el.querySelector('.home-draft')).not.toBeNull();
  expect(c.rows()).toHaveLength(0);
  secondVisible.set(false);
  expect(c.rows()).toHaveLength(1);
  expect(home.el.querySelector('.home-draft')).toBeNull();
  homeVisible.set(true);
  await vi.waitFor(() => expect(home.el.querySelector('.home-draft')).not.toBeNull());
  home.draw([]);
  const row = home.el.querySelector<HTMLElement>('.home-draft');
  expect(row?.querySelector('time')?.textContent).toBe('posting…');
  expect(row?.getAttribute('aria-label')).toBeNull();
  expect(row?.querySelector('.acts')).not.toBeNull(); // the room of the signed note's action row
  c.sends[0]?.watch.signed?.('abc');
  home.draw([]);
  expect(home.el.querySelector('.home-draft time')?.textContent).toBe('sending…');
  const pending = { ...note('abc'), pending: true };
  const verified = document.createElement('article');
  home.draw([pending], () => verified);
  expect(verified.hidden).toBe(false);
  expect(home.el.querySelector('.home-draft')).toBeNull();
  homeVisible.set(false);
  home.draw([pending], () => verified);
  expect(verified.hidden).toBe(true);
  expect(home.el.querySelector('.home-draft')).toBeNull();
  home.draw([{ ...pending, pending: false }], () => verified);
  expect(verified.hidden).toBe(false);
  c.sends[0]?.done({ id: 'abc', delivery: relays('ok') });
  await vi.waitFor(() => expect(c.rows()).toHaveLength(0));
  c.off();
  offSecond();
  off();
});

it('hands extension approval and Cancel to Home when it becomes visible', async () => {
  const c = composer();
  const state = c.engine.accounts.get();
  c.engine.accounts.set({
    ...state,
    accounts: state.accounts.map((a) => ({ ...a, signer: 'extension' })),
  });
  const homeVisible = setup().visible;
  homeVisible.set(false);
  const home = mountHomeDrafts({ ...c.env, visible: homeVisible });
  const off = home.watch(() => home.draw([]));
  c.post('extension draft');
  await vi.waitFor(() => expect(c.sends).toHaveLength(1));
  const watch = c.sends[0]!.watch;
  expect(c.rows().join()).toContain('Sending…');
  home.draw([]);
  expect(home.el.querySelector('.home-draft')).toBeNull();
  watch.signerWait?.('finding');
  expect(c.rows().join()).toContain('Looking for your signer extension');
  expect(c.el.querySelector('.signer-cancel')).toBeNull();
  watch.signerWait?.('approval');
  home.draw([]);
  expect(c.rows().join()).toContain('Approve there to send.');
  homeVisible.set(true);
  expect(c.rows()).toHaveLength(0);
  const cancel = home.el.querySelector<HTMLButtonElement>('.signer-cancel');
  expect(cancel?.textContent).toBe('Cancel');
  cancel?.click();
  expect(watch.signerSignal?.aborted).toBe(true);
  c.field.focus();
  c.sends[0]?.done({ ok: false, error: { code: 'cancelled' } });
  homeVisible.set(false);
  await vi.waitFor(() => expect(c.rows().join()).toContain('Not sent.'));
  expect(c.rows().join()).toContain('extension draft');
  expect([...c.el.querySelectorAll('.cdraft button')].map((b) => b.textContent)).toEqual([
    'Retry',
    'Edit',
    'Remove',
  ]);
  const homeButtons = () =>
    [...home.el.querySelectorAll<HTMLButtonElement>('.cdraft button')].map(
      (button) => button.textContent,
    );
  homeVisible.set(true);
  expect(c.rows()).toHaveLength(0);
  expect(homeButtons().filter((label) => label === 'Retry')).toHaveLength(1);
  expect(document.activeElement).toBe(c.field);
  c.off();
  expect(homeButtons().filter((label) => label === 'Retry')).toHaveLength(1);
  off();
});

it('keeps the action row room of a pending note in Home empty, and records the send for the report', async () => {
  forgetSends();
  const c = composer();
  const visible = setup().visible;
  const home = mountHomeDrafts({ ...c.env, visible });
  const off = home.watch(() => home.draw([]));
  c.post('stuck in Home');
  await vi.waitFor(() => expect(home.el.querySelector('.home-draft')).not.toBeNull());
  home.draw([]);
  const acts = home.el.querySelector<HTMLElement>('.home-draft .acts');
  expect(acts?.children).toHaveLength(0);
  expect(acts?.getAttribute('aria-hidden')).toBe('true');
  // The send log goes to Settings › About › Copy for a report instead, without the note's words.
  const report = sendLogs();
  expect(report).toContain('lava89 post timing');
  expect(report).toContain('status: signing');
  expect(report).not.toContain('stuck in Home');
  c.off();
  off();
});
