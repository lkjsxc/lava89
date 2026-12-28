// Something arriving redraws a list: what the reader holds in it stays (owner Post 435251).
import { afterEach, expect, it, vi } from 'vitest';
import { byHandle } from '../src/engine/mock/people.ts';
import type { Mention, NoteRow, Row } from '../src/engine/protocol.ts';
import { h } from '../src/shared/h.ts';
import { createMentions } from '../src/views/compose-mentions.ts';
import { createRowList } from '../src/views/feed-draw.ts';
import { type Keyed, reconcile } from '../src/views/lists.ts';
import { note } from './public-snapshots-support.ts';
import { vaultEnv } from './vault-ui-fixture.ts';
import { setup } from './wishes-support.ts';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
  document.body.replaceChildren();
  localStorage.clear();
});

/** One note whose body is about to be drawn anew, as when a preview or a quote arrives. */
function feed(patch: Partial<NoteRow> = {}) {
  const f = vaultEnv();
  document.body.append(f.el);
  Object.assign(f.env.engine, { activity: { watch: () => () => {} } });
  const rows = createRowList(f.el, f.env, false);
  cleanup.push(f.dispose, () => rows.dispose());
  const row = { ...note(), author: { ...note().author, picture: undefined }, ...patch };
  rows.draw([row]);
  const old = rows.node(row.key)!;
  const redraw = (): HTMLElement => {
    const more = { k: 'text', text: ' and what arrived' } as const;
    rows.draw([{ ...row, segments: [...row.segments, more] }]);
    const next = rows.node(row.key)!;
    expect(next).not.toBe(old);
    return next;
  };
  return { old, redraw };
}

it('keeps the keyboard on the same control of a note drawn anew', () => {
  const f = feed();
  f.old.querySelector<HTMLElement>('.a-more')!.focus();
  const next = f.redraw();
  expect(document.activeElement).toBe(next.querySelector('.a-more'));
});

it('keeps the words selected in a note drawn anew', () => {
  const f = feed();
  const walk = document.createTreeWalker(f.old, NodeFilter.SHOW_TEXT);
  while (!walk.nextNode()?.textContent?.includes('verified'));
  const range = document.createRange();
  range.setStart(walk.currentNode, 2);
  range.setEnd(walk.currentNode, 10);
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
  const next = f.redraw();
  expect(document.getSelection()!.toString()).toBe('verified');
  expect(next.contains(document.getSelection()!.anchorNode)).toBe(true);
});

it('keeps an open list of who reacted open', () => {
  const f = feed({ reactions: [{ emoji: '🔥', count: 3, mine: false }] as NoteRow['reactions'] });
  const toggle = f.old.querySelector<HTMLElement>('.reactors-toggle')!;
  toggle.click();
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(f.redraw().querySelector('.reactors-toggle')!.getAttribute('aria-expanded')).toBe('true');
});

it('keeps the keyboard on a list row that is itself the control', () => {
  const parent = h('div', {});
  document.body.append(parent);
  const cache: Keyed = new Map();
  const draw = (rows: { key: string; text: string }[]): void =>
    reconcile(parent, cache, rows, (r) => h('button', { 'data-f': 'open' }, r.text));
  draw([
    { key: 'a', text: 'one' },
    { key: 'b', text: 'two' },
  ]);
  (parent.children[1] as HTMLElement).focus();
  draw([
    { key: 'a', text: 'one' },
    { key: 'b', text: 'two, and a new message' },
  ]);
  expect(document.activeElement).toBe(parent.children[1]);
});

it('keeps the marked person when an answer reorders the people', async () => {
  const x = setup();
  const people = ['lena', 'taro', 'sam'].map((n) => byHandle(n).author);
  const rows = (list: typeof people): Row[] =>
    list.map((author) => ({ kind: 'person', key: author.pubkey, author }) as unknown as Row);
  let answer: (next: readonly Row[]) => void = () => {};
  vi.spyOn(x.env.engine, 'open').mockImplementation((_q, on) => {
    answer = (next) => on.rows(next, true, true);
    return { window() {}, visible() {}, close() {} } as never;
  });
  const area = document.createElement('textarea');
  const state: { mentions?: Mention[] } = {};
  const picker = createMentions(area, x.env, state, vi.fn());
  cleanup.push(() => picker.dispose());
  x.el.append(area, picker.el, picker.preview);
  area.value = '@a';
  area.setSelectionRange(2, 2);
  area.dispatchEvent(new Event('input'));
  await Promise.resolve();
  answer(rows(people));
  area.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }));
  answer(rows([people[2]!, people[0]!, people[1]!]));
  area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
  expect(state.mentions?.[0]?.pubkey).toBe(people[1]!.pubkey);
});
