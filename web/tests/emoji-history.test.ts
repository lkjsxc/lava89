import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmojiHistoryOutput } from '../src/engine/protocol.ts';
import * as emojiSource from '../src/shared/emoji-table.ts';
import { mergeUsage, recordPick, SHOWN, type Used, usedEmoji } from '../src/shared/emoji-used.ts';
import { kv } from '../src/shared/storage.ts';
import { openEmojiPicker } from '../src/views/emoji-picker.ts';
import { person, setup } from './wishes-support.ts';

const DAY = 86_400_000;
const now = 100 * DAY;
const usage = (emoji: string, n = 1, at = now): Used => ({ emoji, n, at });
const own = `10030:${person.pubkey}:`;
const set = `30030:${person.pubkey}:cats`;

beforeEach(() => kv.remove('emoji:used:2'));
afterEach(() => {
  window.dispatchEvent(new Event('blur'));
  document.body.replaceChildren();
  kv.remove('emoji:used:2');
  vi.restoreAllMocks();
});

describe('account history and device picks', () => {
  it('shows the latest pick, then combines frequency while keeping composer-only choices', () => {
    const device = [usage('🌱', 1, now + 1), usage('🔥', 2), usage('🎨', 1, now - DAY)];
    const history = [usage('🔥', 4), usage('⭐', 3), usage('🌱', 1, now - DAY)];
    const merged = mergeUsage(device, history, now + 1);
    expect(merged.map((entry) => entry.emoji)).toEqual(['🌱', '🔥', '⭐', '🎨']);
    expect(merged.find((entry) => entry.emoji === '🔥')?.n).toBe(6);
    expect(device[1]?.n).toBe(2);
    expect(history[0]?.n).toBe(4);
  });

  it('does not make an old account count fresh when this device chooses it once', () => {
    const merged = mergeUsage(
      [usage('🔥'), usage('🌱', 1, now + 1)],
      [usage('🔥', 64, now - 84 * DAY), usage('⭐', 3, now - 1)],
      now + 1,
    );
    expect(merged.map((entry) => entry.emoji)).toEqual(['🌱', '⭐', '🔥']);
    expect(merged.find((entry) => entry.emoji === '🔥')?.n).toBeCloseTo(2);
  });

  it('keeps custom pictures and sources distinct while merging an exact identity', () => {
    const cat = {
      ...usage(':cat:', 2),
      source: set,
      address: set,
      url: 'https://emoji.example/cat.png',
      set: 'Cats',
    };
    const merged = mergeUsage(
      [cat, { ...cat, source: own, n: 1 }],
      [
        { ...cat, n: 4 },
        { ...cat, url: 'https://emoji.example/other.png', n: 1 },
      ],
      now,
    );
    expect(merged).toHaveLength(3);
    expect(merged.find((entry) => entry.source === set && entry.url === cat.url)).toEqual({
      ...cat,
      n: 6,
    });
    expect(merged.find((entry) => entry.source === own)?.url).toBe(cat.url);
    expect(merged.some((entry) => entry.url === 'https://emoji.example/other.png')).toBe(true);
  });

  it('merges Unicode by its characters and preserves the selected skin tone', () => {
    const merged = mergeUsage(
      [usage('👋🏽', 2), usage('👋', 1)],
      [{ ...usage('👋🏽', 3), source: set }],
      now,
    );
    expect(merged.map((entry) => [entry.emoji, entry.n])).toEqual([
      ['👋🏽', 5],
      ['👋', 1],
    ]);
  });

  it('keeps two rows, retains bounded alternatives, and never stores the account history here', () => {
    recordPick({ emoji: '🎨' }, now + 100);
    const history = Array.from({ length: 500 }, (_, i) => ({
      ...usage(`:cat${i}:`, 1, now - i),
      source: set,
      url: `https://emoji.example/cat${i}.png`,
    }));
    expect(mergeUsage([], history, now)).toHaveLength(48);
    const shown = usedEmoji(now + 100, history);
    expect(shown).toHaveLength(SHOWN);
    expect(shown[0]?.emoji).toBe('🎨');
    expect(kv.get('emoji:used:2')).toEqual([usage('🎨', 1, now + 100)]);
    expect(usedEmoji(now + 100).map((entry) => entry.emoji)).toEqual(['🎨']);
  });
});

function pickerFixture() {
  vi.spyOn(emojiSource, 'emojiTableNow').mockReturnValue(emojiSource.COMMON);
  const fixture = setup();
  let active = person.pubkey;
  let receive: (message: EmojiHistoryOutput) => void = () => {};
  const cancelled = vi.fn();
  const watch = vi.fn((_account: string, listener: typeof receive) => {
    receive = listener;
    return cancelled;
  });
  Object.assign(fixture.engine, { me: () => active, emojiHistory: { watch } });
  const anchor = document.createElement('button');
  fixture.el.append(anchor);
  const open = () => openEmojiPicker(fixture.env, anchor, vi.fn());
  const frequent = () =>
    [...fixture.env.layer.querySelectorAll<HTMLElement>('.egroup[data-section="used"] .ecell')].map(
      (cell) => cell.getAttribute('aria-label'),
    );
  const reply = (account: string, picks: readonly Used[]): EmojiHistoryOutput => ({
    t: 'emoji.history',
    req: 'history-test',
    account,
    picks,
    refreshedAt: now,
    pending: false,
  });
  return {
    ...fixture,
    open,
    frequent,
    watch,
    cancelled,
    receiver: () => receive,
    reply,
    switchTo(account: string) {
      active = account;
      fixture.engine.accounts.set({ ...fixture.engine.accounts.get(), active: account });
    },
  };
}

it('opens immediately, accepts public-key history, and releases the finite lookup on close', () => {
  recordPick({ emoji: '🎨' }, now + 1);
  const f = pickerFixture();
  f.engine.accounts.set({
    active: person.pubkey,
    accounts: [{ author: person, signer: 'none', unread: 0 }],
  });
  f.open();
  expect(f.env.layer.querySelector('.epick')?.isConnected).toBe(true);
  expect(f.watch).toHaveBeenCalledWith(person.pubkey, expect.any(Function));
  expect(f.frequent()).toEqual(['🎨']);
  f.receiver()(f.reply(person.pubkey, [usage('🔥')]));
  expect(f.frequent()).toEqual(['🎨', '🔥']);
  f.receiver()(f.reply('b'.repeat(64), [usage('❌', 1, now + 2)]));
  expect(f.frequent()).toEqual(['🎨', '🔥']);
  window.dispatchEvent(new Event('blur'));
  expect(f.cancelled).toHaveBeenCalledTimes(1);
  expect(f.requests[0]?.closed).toBe(true);
  f.receiver()(f.reply(person.pubkey, [usage('❌')]));
  expect(f.env.layer.querySelector('.epick')).toBeNull();
});

it('closes on an account switch and never uses the old history in the next account picker', () => {
  const f = pickerFixture();
  f.open();
  const old = f.receiver();
  old(f.reply(person.pubkey, [usage('🔥')]));
  expect(f.frequent()).toEqual(['🔥']);
  const next = 'b'.repeat(64);
  f.switchTo(next);
  expect(f.env.layer.querySelector('.epick')).toBeNull();
  expect(f.cancelled).toHaveBeenCalledTimes(1);
  f.open();
  old(f.reply(person.pubkey, [usage('❌')]));
  expect(f.frequent()).toEqual([]);
  f.receiver()(f.reply(next, [usage('🌱')]));
  expect(f.frequent()).toEqual(['🌱']);
});

it('keeps composer choices for a signed-out reader without requesting account history', () => {
  recordPick({ emoji: '🎨' }, now);
  const f = pickerFixture();
  f.switchTo('');
  f.open();
  expect(f.watch).not.toHaveBeenCalled();
  expect(f.frequent()).toEqual(['🎨']);
});
