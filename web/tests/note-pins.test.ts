import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Account, NoteRow } from '../src/engine/protocol.ts';
import { setLang, t } from '../src/shared/i18n.ts';
import { confirmSheet } from '../src/views/confirm-sheet.ts';
import { actionRow } from '../src/views/note-actions.ts';
import { note } from './public-snapshots-support.ts';
import { account, deferred, failure, PUBKEY, success, tick, vaultEnv } from './vault-ui-fixture.ts';

const cleanup: (() => void)[] = [];
const owned = (pinned = false): NoteRow => ({
  ...note(),
  author: account().author,
  mine: { own: true, bookmarked: false, reposted: false, pinned },
});
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(fn, 16));
});
afterEach(() => {
  window.dispatchEvent(new Event('blur'));
  for (const dispose of cleanup.splice(0).reverse()) dispose();
  document.body.replaceChildren();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function menu(row = owned(), extra: Partial<Account> = {}, version = 18) {
  const fixture = vaultEnv(extra, version);
  cleanup.push(fixture.dispose);
  const actions = actionRow(row, fixture.env);
  if (actions) fixture.el.append(actions);
  fixture.el.querySelector<HTMLButtonElement>('.a-more')?.click();
  const item = (label: string) =>
    [...fixture.env.layer.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (button) => button.textContent === label,
    );
  return { ...fixture, item };
}

/** The mis-tap guard: Pin and Unpin ask first; `yes` presses the action, otherwise Cancel. */
async function answer(yes = true): Promise<string> {
  await tick();
  const sheet = document.querySelector<HTMLDialogElement>('dialog.confirm-sheet');
  const text = sheet?.textContent ?? '';
  const buttons = [...(sheet?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
  (yes ? buttons[0] : buttons[1])?.click();
  await tick();
  return text;
}

it('asks before pinning or unpinning, and Cancel changes nothing', async () => {
  for (const [pinned, ask] of [
    [false, 'Pin this note to your profile?'],
    [true, 'Unpin this note from your profile?'],
  ] as const) {
    const f = menu(owned(pinned));
    f.item(pinned ? 'Unpin' : 'Pin')!.click();
    expect(await answer(false)).toBe(`${ask}${pinned ? 'Unpin' : 'Pin'}Cancel`);
    expect(document.querySelector('dialog.confirm-sheet')).toBeNull();
    expect(f.act).not.toHaveBeenCalled();
    expect(f.env.layer.querySelector('.toast.undo')).toBeNull();
  }
});

it("asks in Japanese in the reader's words", async () => {
  setLang('ja');
  try {
    const asked = confirmSheet(t('pin.ask'), t('act.pin'));
    expect(await answer(false)).toBe(
      'このノートをプロフィールにピン留めしますか？ピン留めキャンセル',
    );
    expect(await asked).toBe(false);
  } finally {
    setLang('en');
  }
});

it.each([false, true])(
  'sends one %s membership change and a fresh inverse on Undo',
  async (pinned) => {
    const f = menu(owned(pinned));
    f.item(pinned ? 'Unpin' : 'Pin')!.click();
    await answer();
    expect(f.act).toHaveBeenCalledExactlyOnceWith({
      a: 'pin',
      as: PUBKEY,
      id: owned().id,
      on: !pinned,
    });
    expect(f.env.layer.querySelector('.toast.undo')?.textContent).toContain(
      pinned ? 'Unpinned' : 'Pinned',
    );
    f.env.layer.querySelector<HTMLButtonElement>('.toast.undo button')!.click();
    await tick();
    expect(f.act.mock.calls.map(([action]) => action)).toEqual([
      { a: 'pin', as: PUBKEY, id: owned().id, on: !pinned },
      { a: 'pin', as: PUBKEY, id: owned().id, on: pinned },
    ]);
  },
);

it.each([
  ['another author', { ...owned(), mine: { ...owned().mine, own: false } }, {}, 18],
  ['article', { ...owned(), eventKind: 30023 }, {}, 18],
  ['channel message', { ...owned(), channel: { id: 'room', name: 'Room' } }, {}, 18],
  ['older engine', owned(), {}, 17],
] as const)('omits Pin for %s', (_name, row, extra, version) => {
  const f = menu(row, extra, version);
  expect(f.item('Pin')).toBeUndefined();
  expect(f.item('Unpin')).toBeUndefined();
  expect(f.act).not.toHaveBeenCalled();
});

it('keeps Pin for a public-key account, drawn off, and a press says why without publishing', async () => {
  const f = menu(owned(), { signer: 'none' });
  const pin = f.item('Pin')!;
  expect(pin.getAttribute('aria-disabled')).toBe('true');
  expect(pin.disabled).toBe(false);
  pin.click();
  await tick();
  expect(f.act).not.toHaveBeenCalled();
  expect(f.env.layer.querySelector('.toast')?.textContent).toContain(
    'signed in with a public key only',
  );
  expect(f.env.layer.querySelector('.toast .lnk')?.textContent).toBe('Change sign-in');
});

it('shows stale-list failure without offering a successful Undo', async () => {
  const f = menu();
  f.act.mockResolvedValue(failure('stale-list'));
  f.item('Pin')!.click();
  await answer();
  expect(f.env.layer.querySelector('.toast:not(.undo)')?.textContent).toBe(
    'Not pinned. Your pinned notes changed elsewhere. Try again.',
  );
  expect(f.env.layer.querySelector('.toast.undo')).toBeNull();
});

it('does not redirect an open menu or a previous Undo after switching accounts', async () => {
  const other = account({ author: { ...account().author, pubkey: 'b'.repeat(64) } });
  const open = menu();
  open.accounts.set({ active: other.author.pubkey, accounts: [account(), other] });
  open.item('Pin')!.click();
  await tick();
  expect(open.act).not.toHaveBeenCalled();

  const done = menu(owned(true));
  done.item('Unpin')!.click();
  await answer();
  const undo = done.env.layer.querySelector<HTMLButtonElement>('.toast.undo button')!;
  done.accounts.set({ active: other.author.pubkey, accounts: [account(), other] });
  undo.click();
  await tick();
  expect(done.act).toHaveBeenCalledTimes(1);
});

it('does not leave an Undo if the account changes while the signer is pending', async () => {
  const f = menu();
  const signing = deferred<ReturnType<typeof success>>();
  f.act.mockReturnValue(signing.promise);
  f.item('Pin')!.click();
  await answer();
  const other = account({ author: { ...account().author, pubkey: 'b'.repeat(64) } });
  f.accounts.set({ active: other.author.pubkey, accounts: [account(), other] });
  signing.resolve(success());
  await tick();
  expect(f.act).toHaveBeenCalledExactlyOnceWith({
    a: 'pin',
    as: PUBKEY,
    id: owned().id,
    on: true,
  });
  expect(f.env.layer.querySelector('.toast.undo')).toBeNull();
});

it('offers Open as JSON for a signed note and no separate Copy event ID (owner Post 196288)', () => {
  const signed = menu();
  expect(signed.item('Open as JSON')).toBeDefined();
  expect(signed.item('Copy event ID')).toBeUndefined();
  document.body.replaceChildren();
  const unsigned = menu({ ...owned(), id: 'draft-1' });
  expect(unsigned.item('Open as JSON')).toBeUndefined();
});
