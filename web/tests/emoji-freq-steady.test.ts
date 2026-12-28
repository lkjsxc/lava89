// Posts 234032, 234231: a background refresh never moves a Frequently used cell under a finger.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EmojiHistoryOutput } from '../src/engine/protocol.ts';
import * as emojiSource from '../src/shared/emoji-table.ts';
import { type Picked, recordPick, SHOWN, steady, type Used } from '../src/shared/emoji-used.ts';
import { kv } from '../src/shared/storage.ts';
import { openEmojiPicker } from '../src/views/emoji-picker.ts';
import { person, setup } from './wishes-support.ts';

const now = 100 * 86_400_000;
const usage = (emoji: string, n = 1, at = now): Used => ({ emoji, n, at });

beforeEach(() => kv.remove('emoji:used:2'));
afterEach(() => {
  vi.restoreAllMocks();
  kv.remove('emoji:used:2');
  document.body.replaceChildren();
});

it('keeps what it showed in place and adds only into free places', () => {
  const p = (emoji: string): Picked => ({ emoji });
  const shown = [p('🎨'), p('⭐')];
  expect(steady(shown, [p('🔥'), p('⭐'), p('🎨')])).toEqual([p('🎨'), p('⭐'), p('🔥')]);
  expect(steady(shown, [p('🔥')])).toEqual([p('🎨'), p('⭐'), p('🔥')]); // what fell out stays
  expect(steady(shown, [p('⭐'), p('🎨')])).toBe(shown); // nothing new: the same drawing
  const full = Array.from({ length: SHOWN }, (_, i) => p(String(i)));
  expect(steady(full, [p('🔥')])).toBe(full);
  // A custom emoji is its picture, not its code.
  const cat = { emoji: ':cat:', url: 'https://emoji.example/a.png', source: 's' };
  const other = { ...cat, url: 'https://emoji.example/b.png' };
  expect(steady([cat], [other, cat])).toEqual([cat, other]);
});

function picker() {
  vi.spyOn(emojiSource, 'emojiTableNow').mockReturnValue(emojiSource.COMMON);
  vi.spyOn(Date, 'now').mockReturnValue(now + 10);
  const f = setup();
  let receive: (message: EmojiHistoryOutput) => void = () => {};
  Object.assign(f.engine, {
    me: () => person.pubkey,
    emojiHistory: {
      watch: (_account: string, listener: typeof receive) => ((receive = listener), () => {}),
    },
  });
  const anchor = document.createElement('button');
  f.el.append(anchor);
  const picks: Picked[] = [];
  openEmojiPicker(f.env, anchor, (p) => picks.push(p));
  const cells = () => [
    ...f.env.layer.querySelectorAll<HTMLElement>('.egroup[data-section="used"] .ecell'),
  ];
  const frequent = () => cells().map((c) => c.getAttribute('aria-label'));
  // Reactions made in another client: a heavy recent 🔥 that now ranks first.
  const arrive = () =>
    receive({
      t: 'emoji.history',
      req: 'h',
      account: person.pubkey,
      picks: [usage('🔥', 9, now + 5)],
      refreshedAt: now,
      pending: false,
    });
  const press = (el: Element, pointerType = 'touch') =>
    el.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        isPrimary: true,
        pointerId: 1,
        pointerType,
      }),
    );
  const release = (pointerType = 'touch') =>
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, pointerType }));
  const click = (el: Element) =>
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  return { el: f.el, layer: f.env.layer, picks, cells, frequent, arrive, press, release, click };
}

it('leaves the pick under the finger in place when history reorders the row while open', () => {
  recordPick({ emoji: '⭐' }, now);
  recordPick({ emoji: '🎨' }, now + 1);
  const p = picker();
  expect(p.frequent()).toEqual(['🎨', '⭐']);
  p.arrive();
  expect(p.frequent()).toEqual(['🎨', '⭐', '🔥']);
  p.click(p.cells()[0]!); // the finger was on its way to 🎨
  expect(p.picks).toEqual([{ emoji: '🎨' }]);
});

it('keeps the row in place after a press it refreshed during', () => {
  recordPick({ emoji: '⭐' }, now);
  recordPick({ emoji: '🎨' }, now + 1);
  const p = picker();
  p.press(p.cells()[0]!, 'mouse'); // pressed on 🎨, then dragged off: no click
  p.arrive(); // held until the press ends
  expect(p.frequent()).toEqual(['🎨', '⭐']);
  p.release('mouse');
  return new Promise<void>((done) =>
    setTimeout(() => {
      // The held refresh is drawn now: 🔥 joins at the end and 🎨 is still first.
      expect(p.frequent()).toEqual(['🎨', '⭐', '🔥']);
      p.click(p.cells()[0]!);
      expect(p.picks).toEqual([{ emoji: '🎨' }]);
      done();
    }, 5),
  );
});

it('stays open while the list it was opened from moves as posts arrive (owner Post 435251)', async () => {
  const p = picker();
  await new Promise((r) => requestAnimationFrame(r));
  p.el.dispatchEvent(new Event('scroll'));
  expect(p.layer.querySelector('.epick')).not.toBeNull();
});
