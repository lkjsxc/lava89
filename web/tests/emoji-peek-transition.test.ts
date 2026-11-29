import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { setLang } from '../src/shared/i18n.ts';
import { installEmojiPeek } from '../src/views/emoji-peek.ts';
import { setup } from './wishes-support.ts';

vi.mock('../src/shared/emoji-table.ts', () => {
  const glyph = {
    emoji: '🦀',
    cat: 3,
    en: 'crab',
    ja: 'カニ',
    code: 'crab',
    words: '',
    common: false,
  };
  return {
    emojiTableNow: () => [glyph],
    emojiTable: async () => [glyph],
    glyphFor: (text: string) => (text === glyph.emoji ? { glyph } : undefined),
  };
});

const { env, el } = setup();
const point = (target: Element, type: string, relatedTarget?: EventTarget | null): void => {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: type !== 'pointerenter' && type !== 'pointerleave',
      pointerType: 'mouse',
      relatedTarget,
    }),
  );
};
const peek = () => env.layer.querySelector<HTMLElement>('.epeek');

beforeAll(() => {
  installEmojiPeek(env.layer, env);
  vi.useFakeTimers();
});
beforeEach(() => {
  setLang('en');
  document.body.append(el, env.layer);
});
afterEach(() => {
  window.dispatchEvent(new Event('blur'));
  el.replaceChildren();
});
afterAll(() => vi.useRealTimers());

function scene() {
  const custom = document.createElement('img');
  custom.className = 'emo';
  custom.alt = ':cat:';
  custom.src = 'https://pictures.test/cat.png';
  const unicode = document.createElement('span');
  unicode.className = 'uemo';
  unicode.textContent = '🦀';
  const elsewhere = document.createElement('button');
  elsewhere.textContent = 'Elsewhere';
  el.append(custom, unicode, elsewhere);
  point(custom, 'pointerover', elsewhere);
  vi.advanceTimersByTime(300);
  const popup = peek()!;
  const action = popup.querySelector<HTMLButtonElement>('.actions button')!;
  expect(action.textContent).toBe('Add to my emoji');
  expect(action.getAttribute('aria-disabled')).toBeNull();
  return { custom, unicode, elsewhere, popup, action };
}

it('names the next Unicode emoji after leaving a collecting popover through its action', () => {
  const { custom, unicode, elsewhere, popup, action } = scene();
  point(custom, 'pointerout', action);
  point(popup, 'pointerenter', custom);
  point(action, 'pointerover', custom);
  // Moving off a child button emits pointerout, followed by pointerleave for the popup.
  point(action, 'pointerout', elsewhere);
  point(popup, 'pointerleave', elsewhere);
  vi.advanceTimersByTime(50);
  point(elsewhere, 'pointerout', unicode);
  point(unicode, 'pointerover', elsewhere);
  vi.advanceTimersByTime(300);
  expect(peek()?.querySelector('.ename')?.textContent).toBe('Crab');
  expect(peek()?.querySelector('.ecode')?.textContent).toBe(':crab:');
  vi.advanceTimersByTime(500);
  expect(peek()?.querySelector('.ename')?.textContent).toBe('Crab');
});

it('does not show a later hover after the pointer left before it opened', () => {
  const { unicode, elsewhere } = scene();
  elsewhere.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
  expect(peek()).toBeNull();
  point(unicode, 'pointerover', elsewhere);
  vi.advanceTimersByTime(100);
  point(unicode, 'pointerout', elsewhere);
  vi.advanceTimersByTime(500);
  expect(peek()).toBeNull();
});

it('keeps the collecting action reachable when the pointer returns to its originating emoji', () => {
  const { custom, elsewhere, popup, action } = scene();
  point(custom, 'pointerout', action);
  point(popup, 'pointerenter', custom);
  point(action, 'pointerover', custom);
  point(action, 'pointerout', custom);
  point(popup, 'pointerleave', custom);
  point(custom, 'pointerover', action);
  // Outgoing events from an unrelated ancestor or sibling do not describe leaving this emoji.
  point(elsewhere, 'pointerout', document.body);
  vi.advanceTimersByTime(500);
  expect(peek()?.querySelector('.actions button')).toBe(action);
});

it.each(['key', 'finger'] as const)(
  'keeps a collecting popover opened by %s through pointer departure',
  (how) => {
    const { custom, elsewhere, popup } = scene();
    if (how === 'key') {
      const origin = document.createElement('button');
      origin.className = 'name';
      el.append(origin);
      origin.append(custom);
      const visible = vi.spyOn(origin, 'matches').mockImplementation((q) => q === ':focus-visible');
      origin.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      visible.mockRestore();
    } else {
      custom.dispatchEvent(
        new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }),
      );
      vi.advanceTimersByTime(420);
      custom.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch' }));
    }
    point(custom, 'pointerout', elsewhere);
    point(popup, 'pointerleave', elsewhere);
    vi.advanceTimersByTime(500);
    expect(peek()?.querySelector('.actions button')?.textContent).toBe('Add to my emoji');
    elsewhere.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }),
    );
    expect(peek()).toBeNull();
  },
);

const focusByKey = (origin: HTMLElement): void => {
  const visible = vi.spyOn(origin, 'matches').mockImplementation((q) => q === ':focus-visible');
  origin.focus();
  visible.mockRestore();
};
const key = (origin: HTMLElement, name: string): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  origin.dispatchEvent(event);
  return event;
};

it.each(['name', 'lnk', 'rchip', 'act-chip', 'excerpt'])(
  'keeps Tab on the normal path from a %s while Down enters its emoji actions',
  (className) => {
    const { custom, unicode } = scene();
    const origin = document.createElement('button');
    origin.className = className;
    origin.append(custom);
    el.prepend(origin);
    unicode.tabIndex = 0;
    focusByKey(origin);
    expect(peek()?.querySelector('.actions button')?.textContent).toBe('Add to my emoji');

    const tab = key(origin, 'Tab');
    expect(tab.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(origin);
    expect(peek()).toBeNull();
    // The browser's default Tab can now reach the note's next emoji.
    focusByKey(unicode);
    expect(peek()?.querySelector('.ename')?.textContent).toBe('Crab');

    focusByKey(origin);
    const action = peek()?.querySelector('.actions button');
    expect(key(origin, 'ArrowDown').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(action);
  },
);

it('lets Tab enter collecting actions from a standalone keyboard emoji', () => {
  const { custom } = scene();
  custom.tabIndex = 0;
  focusByKey(custom);
  const action = peek()?.querySelector('.actions button');
  expect(key(custom, 'Tab').defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(action);
});
