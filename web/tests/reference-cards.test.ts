import { afterEach, expect, it, vi } from 'vitest';
import type { Quote, ReferenceSegment, Segment } from '../src/engine/protocol.ts';
import { createSettings } from '../src/shared/settings.ts';
import { segments } from '../src/views/parts.ts';
import { flowBody } from '../src/views/reference-cards.ts';
import { syncReferenceSlots } from '../src/views/reference-slot.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { note } from './public-snapshots-support.ts';

const author = note().author;
const ok = (id: string): Quote => ({
  state: 'ok',
  id,
  author,
  at: 1000,
  segments: [{ k: 'text', text: `Post ${id}` }],
  media: [],
});
const ref = (id: string, quote: Quote): ReferenceSegment => ({
  k: 'ref',
  bech32: `note1${id}`,
  text: 'Someone: …',
  fallback: { kind: 'note', author: 'Someone' },
  quote,
});
const nl: Segment = { k: 'text', text: '\n' };
const words = (list: readonly Segment[]) => document.createTextNode(JSON.stringify(list));
/** The body as drawn: its children in one box. */
const draw = (list: readonly Segment[], e = env(), quotes?: readonly Quote[]): HTMLElement => {
  const box = document.createElement('div');
  box.append(...(flowBody(list, e, 'host', { words, quotes }).flat(9) as Node[]));
  document.body.append(box);
  box.dataset.previewScope = 'true';
  box.getBoundingClientRect = () => new DOMRect(0, 0, 400, 800);
  for (const slot of box.querySelectorAll<HTMLElement>('[data-ref-slot]'))
    slot.getBoundingClientRect = () => new DOMRect(0, 0, 400, 100);
  while (syncReferenceSlots(box, box).more) {}
  return box;
};
const open = vi.fn();
const env = () => ({ instance: 'cards', settings: createSettings(), open }) as unknown as ViewEnv;

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  open.mockClear();
  vi.restoreAllMocks();
});

it('draws a standalone post as a card that opens it, with no label left in the words', () => {
  const e = env();
  const cards = draw([ref('a', ok('a'))], e);
  expect(cards.childNodes).toHaveLength(1);
  expect(cards?.querySelector('.quote .qtext')?.textContent).toBe('Post a');
  cards?.querySelector<HTMLElement>('.quote')?.click();
  expect(open).toHaveBeenCalledWith(
    'thread',
    expect.objectContaining({ id: 'a' }),
    expect.anything(),
  );
  expect(document.body.textContent).not.toMatch(/Note · |Someone: …/);
});

it('says an unavailable post truthfully and keeps the old full label as its name', () => {
  const cards = draw([ref('g', { state: 'deleted', id: 'g' })]);
  const line = cards.querySelector('.refgone');
  expect(line?.textContent).toBe('Post unavailable');
  expect(line?.getAttribute('aria-label')).toBe('Someone: …');
});

it('holds a quiet card while a post is looked for', () => {
  const cards = draw([ref('w', { state: 'loading', id: 'w' })]);
  expect(cards.querySelector('.quote.qloading')).not.toBeNull();
});

it('shows every card without a count limit', () => {
  const list = ['a', 'b', 'c', 'd', 'e'].flatMap((id) => [ref(id, ok(id)), nl]);
  const cards = draw(list);
  expect(cards?.querySelectorAll('.quote')).toHaveLength(5);
  expect(cards?.querySelector('.refmore')).toBeNull();
});

it('does not draw again a post whose card the note already has', () => {
  const cards = draw([ref('a', ok('a'))], env(), [ok('a')]);
  expect(cards.querySelectorAll('.quote')).toHaveLength(1);
  expect(cards.querySelector('.refcards')).toBeNull();
});

it('reads a post in a sentence as its author and first words, an unknown one as whose it is', () => {
  const e = env();
  const named = ref('a', ok('a'));
  const [link] = segments([named], e);
  document.body.append(link as Node);
  expect(document.querySelector('.refword')?.textContent).toBe(`${author.name}: Post a`);
  const known: ReferenceSegment = {
    k: 'ref',
    bech32: 'note1zz',
    text: 'Someone: …',
    fallback: { kind: 'note', author: 'Someone' },
  };
  const [whose] = segments([known], e);
  expect((whose as HTMLElement).textContent).toBe('Someone: …');
  const bare = 'note1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqq';
  const [unknown] = segments(
    [{ k: 'ref', bech32: bare, text: bare, fallback: { kind: 'note' } }],
    e,
  );
  expect((unknown as HTMLElement).textContent).toBe('note1qqqqqqq…qqqq');
});

it('does not mount a card behind the fold until it becomes uncovered', () => {
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800);
  const box = document.createElement('div');
  box.dataset.previewScope = 'true';
  box.getBoundingClientRect = () => new DOMRect(0, 0, 400, 800);
  const content = document.createElement('div');
  content.className = 'content folded';
  content.getBoundingClientRect = () => new DOMRect(0, 0, 400, 200);
  content.append(
    ...(flowBody([ref('a', ok('a')), nl, ref('b', ok('b'))], env(), 'host', { words }).flat(
      9,
    ) as Node[]),
  );
  box.append(content);
  document.body.append(box);
  const cards = [...content.querySelectorAll<HTMLElement>('[data-ref-slot]')];
  cards.forEach((card, i) => {
    card.getBoundingClientRect = () => new DOMRect(0, i * 250, 400, 100);
  });
  expect(syncReferenceSlots(box, box).ids).toEqual(['a']);
  expect(cards[0]?.querySelector('.qtext')).not.toBeNull();
  expect(cards[1]?.querySelector('.qloading')).not.toBeNull();
  content.classList.remove('folded');
  expect(syncReferenceSlots(box, box).ids).toEqual(['a', 'b']);
  expect(cards[1]?.querySelector('.qtext')).not.toBeNull();
});

it('checks previews in nearby rows after a fast jump and reversal', () => {
  const view = document.createElement('div');
  view.dataset.previewScope = 'true';
  view.getBoundingClientRect = () => new DOMRect(0, 0, 400, 600);
  const list = document.createElement('div');
  view.append(list);
  document.body.append(view);
  let scroll = 0;
  const reads = Array.from({ length: 100 }, (_, i) => {
    const row = document.createElement('div');
    const preview = document.createElement('div');
    preview.dataset.previews = String(i);
    row.getBoundingClientRect = () => new DOMRect(0, 300 * i - scroll, 400, 300);
    const read = vi.fn(() => new DOMRect(0, 300 * i - scroll + 100, 400, 50));
    preview.getBoundingClientRect = read;
    row.append(preview);
    list.append(row);
    return read;
  });
  expect(syncReferenceSlots(view, view, list).previews).toEqual(['0', '1', '2', '3']);
  scroll = 15000;
  expect(syncReferenceSlots(view, view, list).previews).toEqual(['49', '50', '51', '52', '53']);
  scroll = 0;
  expect(syncReferenceSlots(view, view, list).previews).toEqual(['0', '1', '2', '3']);
  expect(reads[80]).not.toHaveBeenCalled();
});

it('draws a string written without nostr: whole, as a link with no quote mark', () => {
  open.mockClear();
  const long = `nevent1${'q'.repeat(90)}`;
  const box = document.createElement('div');
  box.append(
    ...(segments([{ k: 'ref', bech32: long, text: long, written: true }], env()) as Node[]),
  );
  const link = box.querySelector('button');
  expect(box.textContent).toBe(long);
  expect(box.querySelector('svg')).toBeNull();
  link?.click();
  expect(open.mock.calls[0]?.slice(0, 2)).toEqual(['thread', { ref: long }]);
});
