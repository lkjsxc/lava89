import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ActResult } from '../src/engine/client.ts';
import type { EmojiChange, EmojiRow, EmojiSetRow } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { UNDO_MS } from '../src/shared/undo.ts';
import { editEmoji } from '../src/views/emoji-edit.ts';
import { emojiEntry } from '../src/views/settings-emoji.ts';
import { person, setup } from './wishes-support.ts';

type Managed = EmojiRow | EmojiSetRow;
const emoji: EmojiRow = {
  kind: 'emoji',
  key: 'cat',
  source: `10030:${person.pubkey}:`,
  set: '',
  code: 'cat',
  url: 'https://pictures.test/cat.png',
};
const set: EmojiSetRow = {
  kind: 'emojiSet',
  key: 'cats',
  address: `30030:${person.pubkey}:cats`,
  title: 'Cats',
  author: person,
  count: 1,
  preview: [{ code: emoji.code, url: emoji.url }],
  available: true,
};
const success = (): ActResult => ({
  t: 'result',
  req: 'saved',
  ok: true,
  id: 'signed-list',
  delivery: [{ url: 'wss://one.test', state: 'ok' }],
});
const tick = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};
const cleanup: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  setLang('en');
});
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function fixture(initial: readonly Managed[] = [emoji]) {
  const f = setup();
  Object.assign(f.engine, { me: () => f.engine.accounts.get().active ?? '' });
  const act = vi.spyOn(f.engine, 'act').mockResolvedValue(success());
  const view = emojiEntry(f.env);
  cleanup.push(view.dispose);
  f.el.append(view.entry.node);
  const list = f.requests.find(({ query }) => query.source === 'emoji-list')!;
  const show = (rows: readonly Managed[]): void => list.handlers.rows(rows, true, true);
  show(initial);
  const remove = (): void =>
    view.entry.node.querySelector<HTMLButtonElement>('[data-f="remove"]')!.click();
  const undo = () => f.env.layer.querySelector<HTMLButtonElement>('.toast.undo button');
  return { ...f, view, act, show, remove, undo };
}

it.each([emoji, set])(
  'withdraws a restored $kind membership Undo, including a retained stale button',
  async (member) => {
    const f = fixture([member]);
    f.remove();
    await tick();
    const oldUndo = f.undo()!;
    expect(oldUndo).not.toBeNull();
    // An older snapshot can arrive after Saved, before the removal snapshot.
    f.show([member]);
    expect(f.undo()).toBe(oldUndo);
    f.show([]);
    const other: Managed =
      member.kind === 'emoji'
        ? { ...member, url: 'https://pictures.test/other.png' }
        : { ...member, address: `30030:${person.pubkey}:other` };
    f.show([other]);
    expect(f.undo()).toBe(oldUndo);
    f.visible.set(false);
    const change: EmojiChange =
      member.kind === 'emoji'
        ? { type: 'emoji', code: member.code, url: member.url }
        : { type: 'set', reference: member.address };
    // The collecting popover uses this same edit path; Settings learns through its list.
    f.act.mockImplementationOnce(async () => {
      f.show([member]);
      return success();
    });
    expect(await editEmoji(f.env, change, true)).toBe(true);
    expect(f.undo()).toBeNull();
    f.show([]);
    const sent = f.act.mock.calls.length;
    oldUndo.click();
    await tick();
    expect(f.act).toHaveBeenCalledTimes(sent);
  },
);

it.each(['signing', 'sending'] as const)(
  'preserves the first removal Undo when a second removal is refused during %s',
  async (phase) => {
    const other = { ...emoji, key: 'dog', code: 'dog' };
    const f = fixture([emoji, other]);
    let done: ((result: ActResult) => void) | undefined;
    f.act.mockImplementationOnce((_action, watch) => {
      if (phase === 'sending') watch?.signed?.('signed-list');
      return new Promise((resolve) => (done = resolve));
    });
    const buttons = f.view.entry.node.querySelectorAll<HTMLButtonElement>('[data-f="remove"]');
    buttons[0]!.click();
    buttons[1]!.click();
    expect(f.act).toHaveBeenCalledTimes(1);
    f.show([other]);
    done?.(success());
    await tick();
    expect(f.undo()?.parentElement?.textContent).toBe('Removed :cat:Undo');
    f.undo()!.click();
    await tick();
    expect(f.act).toHaveBeenCalledTimes(2);
    expect(f.act.mock.calls[1]?.[0]).toMatchObject({
      a: 'emoji.edit',
      change: { type: 'emoji', code: 'cat' },
      on: true,
    });
  },
);

it('does not resurrect Undo when membership returns before a late removal acceptance', async () => {
  const f = fixture();
  let done: ((result: ActResult) => void) | undefined;
  f.act.mockReturnValue(new Promise((resolve) => (done = resolve)));
  f.remove();
  f.show([]);
  f.show([emoji]);
  done?.(success());
  await tick();
  expect(f.undo()).toBeNull();
});

it('offers a live Undo when a failed removal is accepted on Retry', async () => {
  const f = fixture();
  f.act.mockImplementationOnce(async (_action, watch) => {
    watch?.signed?.('signed-list');
    f.show([]);
    return {
      t: 'result',
      req: 'failed',
      ok: false,
      id: 'signed-list',
      error: { code: 'relay-unreachable' },
    };
  });
  f.remove();
  await tick();
  expect(f.undo()).toBeNull();
  f.view.entry.node.querySelector<HTMLButtonElement>('.semoji-status button')!.click();
  await tick();
  expect(f.undo()).not.toBeNull();
  f.undo()!.click();
  await tick();
  expect(f.act.mock.calls.at(-1)?.[0]).toEqual({
    a: 'emoji.edit',
    as: person.pubkey,
    change: { type: 'emoji', code: emoji.code, url: emoji.url, address: undefined },
    on: true,
  });
});

it.each(['account', 'dispose'] as const)(
  'withdraws Undo and ignores late removal success after %s changes',
  async (how) => {
    const f = fixture();
    f.remove();
    await tick();
    f.show([]);
    const oldUndo = f.undo()!;
    const end = (): void => {
      if (how === 'dispose') f.view.dispose();
      else f.engine.accounts.set({ ...f.engine.accounts.get(), active: 'b'.repeat(64) });
    };
    end();
    expect(f.undo()).toBeNull();
    oldUndo.click();
    await tick();
    expect(f.act).toHaveBeenCalledTimes(1);

    const waiting = fixture();
    let done: ((result: ActResult) => void) | undefined;
    waiting.act.mockReturnValue(new Promise((resolve) => (done = resolve)));
    waiting.remove();
    if (how === 'dispose') waiting.view.dispose();
    else waiting.engine.accounts.set({ ...waiting.engine.accounts.get(), active: 'b'.repeat(64) });
    done?.(success());
    await tick();
    expect(waiting.undo()).toBeNull();
  },
);

it('keeps only three live Undo records and expires their callbacks with their toasts', async () => {
  let rows = [0, 1, 2, 3].map((n) => ({ ...emoji, key: `cat${n}`, code: `cat${n}` }));
  const f = fixture(rows);
  f.act.mockImplementation(async (action) => {
    if (action.a === 'emoji.edit' && !action.on && action.change.type === 'emoji') {
      const code = action.change.code;
      rows = rows.filter((row) => row.code !== code);
      f.show(rows);
    }
    return success();
  });
  f.remove();
  await tick();
  const first = f.undo()!;
  for (let n = 0; n < 3; n++) {
    f.remove();
    await tick();
  }
  expect(f.env.layer.querySelectorAll('.toast.undo')).toHaveLength(3);
  first.click();
  await tick();
  expect(f.act).toHaveBeenCalledTimes(4);
  const last = f.undo()!;
  vi.advanceTimersByTime(UNDO_MS);
  expect(f.undo()).toBeNull();
  last.click();
  await tick();
  expect(f.act).toHaveBeenCalledTimes(4);
});
