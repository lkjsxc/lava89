// A signed post the engine has no record of (its first write failed, or the browser dropped the database) must not
// stand as "sending…" for ever: it says no relay confirmed it, can be sent again or removed, and leaves on proof.
import { afterEach, expect, it, vi } from 'vitest';
import type { ActResult } from '../src/engine/client.ts';
import { createNoteOutbox } from '../src/engine/client-note-outbox.ts';
import type { Delivery, NoteOutboxStatus, Row } from '../src/engine/protocol.ts';
import { t } from '../src/shared/i18n.ts';
import { loadViewState, saveViewState } from '../src/shared/view-state.ts';
import { createChannelOutbox } from '../src/views/compose-outbox.ts';
import { mountHomeDrafts } from '../src/views/home-drafts.ts';
import { note } from './public-snapshots-support.ts';
import { setup } from './wishes-support.ts';

afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
});
let serial = 0;
const id = 'd'.repeat(64);

/** The page after a reload: one signed draft in storage, and a Worker that answers as the test says. */
function reloaded(saved: { delivery?: Delivery[]; notePhase?: string } = {}) {
  const x = setup();
  const pubkey = (++serial).toString(16).padStart(64, 'a');
  const accounts = x.engine.accounts
    .get()
    .accounts.map((a) => ({ ...a, author: { ...a.author, pubkey } }));
  x.engine.accounts.set({ active: pubkey, accounts });
  x.engine.me = () => pubkey;
  const posted: { t: string }[] = [];
  const outbox = createNoteOutbox({ post: (m) => posted.push(m), listen() {}, close() {} });
  Object.assign(x.engine, { noteOutbox: outbox });
  const act = vi.fn((..._: unknown[]) => new Promise<ActResult>(() => undefined));
  Object.assign(x.engine, { act });
  const key = crypto.randomUUID();
  const item = { as: pubkey, draft: { text: 'test' }, homeKey: key, noteKey: key, signed: id };
  const view = `${x.env.instance}:outbox`;
  saveViewState(view, { id: crypto.randomUUID(), drafts: [{ ...item, ...saved }] });
  const home = mountHomeDrafts({ ...x.env, visible: setup().visible });
  let rows: Row[] = [];
  const offHome = home.watch(() => home.draw(rows));
  const box = createChannelOutbox(
    x.env,
    [],
    () => {},
    () => {},
    () => false,
  );
  const answer = (...statuses: Partial<NoteOutboxStatus>[]): void =>
    void outbox.receive({
      t: 'note.outbox',
      account: pubkey,
      keys: [key],
      statuses: statuses.map((s) => ({
        key,
        account: pubkey,
        id,
        phase: 'retrying',
        attempts: 1,
        delivery: [],
        ...s,
      })),
    });
  return {
    answer,
    act,
    posted,
    row: () => home.el.querySelector<HTMLElement>('.home-draft'),
    button: (label: string) =>
      [...home.el.querySelectorAll('button')].find((b) => b.textContent === label),
    arrive(next: Row[]) {
      rows = next;
      home.draw(rows);
    },
    drafts: () => loadViewState<{ drafts: unknown[] }>(view).drafts,
    off() {
      box.dispose();
      offHome();
      outbox.dispose();
    },
  };
}

it('says no relay confirmed a post the engine has no record of, and offers Retry, Edit and Remove', () => {
  const x = reloaded();
  x.answer();
  expect(x.row()?.textContent).toContain(t('compose.unconfirmed'));
  expect(x.row()?.textContent).not.toContain(t('note.sending'));
  for (const label of ['Retry', 'Edit', 'Remove']) expect(x.button(label)).toBeDefined();
  x.answer();
  expect(x.drafts()).toHaveLength(1); // the text is never dropped by itself
  x.off();
});

it('Remove takes it away at once and for good', () => {
  const x = reloaded();
  x.answer();
  x.button('Remove')?.click();
  expect(x.row()).toBeNull();
  expect(x.drafts()).toHaveLength(0);
  expect(x.posted.map((m) => m.t)).toContain('note.discard'); // a record that turns up later must not send it
  x.off();
});

it('Retry sends the same draft once more under a new key', () => {
  const x = reloaded();
  x.answer();
  x.button('Retry')?.click();
  expect(x.act).toHaveBeenCalledTimes(1);
  expect(x.act.mock.calls[0]?.[0]).toMatchObject({ what: { draft: { text: 'test' } } });
  expect(x.row()?.textContent).not.toContain(t('compose.unconfirmed'));
  x.answer({ phase: 'retrying' }); // the old key's late answer is not about this send
  expect(x.row()?.textContent).not.toContain(t('compose.retrying', { n: 1 }));
  x.off();
});

it('follows the record again when it turns up after all', () => {
  const x = reloaded();
  x.answer();
  x.answer({ phase: 'retrying', attempts: 3 });
  expect(x.row()?.textContent).toContain(t('compose.retrying', { n: 3 }));
  x.answer({ phase: 'sent', delivery: [{ url: 'wss://r.test/', state: 'ok' }] });
  expect(x.row()).toBeNull();
  expect(x.drafts()).toHaveLength(0);
  x.off();
});

it('leaves when a relay had already accepted it', () => {
  const x = reloaded({ delivery: [{ url: 'wss://r.test/', state: 'ok' }] });
  x.answer();
  expect(x.row()).toBeNull();
  expect(x.drafts()).toHaveLength(0);
  x.off();
});

it('leaves when the post itself arrives confirmed, not while it is only our own copy', async () => {
  const x = reloaded();
  x.answer();
  x.arrive([{ ...note(id), pending: true }]);
  await Promise.resolve();
  expect(x.drafts()).toHaveLength(1);
  x.arrive([note(id)]);
  await Promise.resolve();
  expect(x.drafts()).toHaveLength(0);
  x.arrive([]);
  expect(x.row()).toBeNull();
  x.off();
});
