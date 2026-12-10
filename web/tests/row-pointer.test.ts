import { afterEach, expect, it, vi } from 'vitest';
import { h } from '../src/shared/h.ts';
import { renderNote } from '../src/views/note.ts';
import { compactCard } from '../src/views/note-card.ts';
import { renderNotification } from '../src/views/notification.ts';
import { note, notification, setup } from './acts-fixture.ts';

afterEach(() => {
  getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

const press = (target: Element, type: string, button: number, shiftKey = false): boolean =>
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button, shiftKey }));

it.each([
  ['note', renderNote, '.text'],
  ['card', compactCard, '.minitext'],
] as const)(
  '%s opens behind on a plain middle press and preserves nested controls',
  (_, render, selector) => {
    const { env, open } = setup();
    const row = note();
    const el = render(row, env);
    document.body.append(el);
    const text = el.querySelector(selector)!;
    const link = h('a', { href: 'https://example.test/' }, 'link');
    const profile = el.querySelector('.name')!;
    text.append(link);
    for (const target of [link, profile]) {
      expect(press(target, 'mousedown', 1)).toBe(true);
      expect(press(target, 'auxclick', 1)).toBe(true);
    }
    expect(open.mock.calls.every(([kind]) => kind === 'profile')).toBe(true);
    open.mockClear();

    getSelection()?.selectAllChildren(text);
    expect(String(getSelection())).not.toBe('');
    press(text, 'click', 0);
    press(text, 'auxclick', 1);
    expect(open).not.toHaveBeenCalled();
    getSelection()?.removeAllRanges();

    expect(press(text, 'mousedown', 1)).toBe(false);
    press(text, 'auxclick', 2);
    expect(open).not.toHaveBeenCalled();
    press(text, 'auxclick', 1);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenLastCalledWith('thread', expect.objectContaining({ id: row.id }), {
      split: false,
      background: true,
    });
    press(text, 'click', 0, true);
    expect(open).toHaveBeenLastCalledWith('thread', expect.objectContaining({ id: row.id }), {
      split: true,
      background: false,
    });
  },
);

it('keeps a compact thread ancestor in place on primary press and opens it behind on middle press', () => {
  const { env, open } = setup();
  const row = { ...note(), look: { compact: true } };
  const el = renderNote(row, env);
  document.body.append(el);
  const expand = vi.fn();
  el.addEventListener('thread-open', expand);
  const text = el.querySelector('.text')!;
  press(text, 'click', 0);
  expect(expand.mock.calls[0]?.[0].detail).toBe(row.id);
  expect(open).not.toHaveBeenCalled();
  expect(press(text, 'mousedown', 1)).toBe(false);
  press(text, 'auxclick', 1);
  expect(open).toHaveBeenCalledWith('thread', expect.objectContaining({ id: row.id }), {
    split: false,
    background: true,
  });
});

it('keeps note and notification-specific descendant exclusions', () => {
  const { env, open } = setup();
  const n = renderNote(note(), env);
  for (const target of [
    h('input'),
    h('video'),
    h('div', { class: 'quote' }),
    h('div', { class: 'rparent' }),
  ]) {
    n.append(target);
    expect(press(target, 'mousedown', 1)).toBe(true);
    press(target, 'auxclick', 1);
  }
  expect(open).not.toHaveBeenCalled();
  const item = notification();
  const el = renderNotification(item, env);
  const nested = h('div', { class: 'nsrc' }, 'embedded source');
  el.append(nested);
  document.body.append(n, el);
  expect(press(nested, 'mousedown', 1)).toBe(true);
  press(nested, 'auxclick', 1);
  expect(open).not.toHaveBeenCalled();
  expect(press(el, 'mousedown', 1)).toBe(false);
  press(el, 'auxclick', 1);
  expect(open).toHaveBeenCalledWith(
    'thread',
    { id: item.target?.id },
    { split: false, background: true },
  );
});

it('a mouse double-click opens a row once; a tap counted as a second click still opens', () => {
  const { env, open } = setup();
  const el = renderNote(note(), env);
  document.body.append(el);
  const text = el.querySelector('.text')!;
  const click = (detail: number, pointerType?: string): void => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail });
    if (pointerType) Object.defineProperty(event, 'pointerType', { value: pointerType });
    text.dispatchEvent(event);
  };
  click(1, 'mouse');
  click(2, 'mouse');
  expect(open).toHaveBeenCalledTimes(1);
  click(2, 'touch');
  expect(open).toHaveBeenCalledTimes(2);
});
