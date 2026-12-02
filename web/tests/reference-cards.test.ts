import { afterEach, expect, it, vi } from 'vitest';
import type { Quote, ReferenceSegment, Segment } from '../src/engine/protocol.ts';
import { createSettings } from '../src/shared/settings.ts';
import { segments } from '../src/views/parts.ts';
import { embedReferences } from '../src/views/reference-cards.ts';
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
  text: 'Note · Someone',
  fallback: { kind: 'note', author: 'Someone' },
  quote,
});
const nl: Segment = { k: 'text', text: '\n' };
const open = vi.fn();
const env = () => ({ instance: 'cards', settings: createSettings(), open }) as unknown as ViewEnv;

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  open.mockClear();
});

it('draws a standalone post as a card that opens it, with no label left in the words', () => {
  const e = env();
  const { inline, cards } = embedReferences([ref('a', ok('a'))], e, 'host');
  expect(inline).toEqual([]);
  document.body.append(cards as HTMLElement);
  expect(cards?.querySelector('.quote .qtext')?.textContent).toBe('Post a');
  cards?.querySelector<HTMLElement>('.quote')?.click();
  expect(open).toHaveBeenCalledWith(
    'thread',
    expect.objectContaining({ id: 'a' }),
    expect.anything(),
  );
  expect(document.body.textContent).not.toMatch(/Note · /);
});

it('says an unavailable post truthfully and keeps the old full label as its name', () => {
  const { cards } = embedReferences([ref('g', { state: 'deleted', id: 'g' })], env(), 'host');
  const line = cards?.querySelector('.refgone');
  expect(line?.textContent).toBe('Post unavailable');
  expect(line?.getAttribute('aria-label')).toBe('Note · Someone');
});

it('holds a quiet card while a post is looked for', () => {
  const { cards } = embedReferences([ref('w', { state: 'loading', id: 'w' })], env(), 'host');
  expect(cards?.querySelector('.quote.qloading')).not.toBeNull();
});

it('shows three cards and counts the rest, which open in place', () => {
  const list = ['a', 'b', 'c', 'd', 'e'].flatMap((id) => [ref(id, ok(id)), nl]);
  const { cards } = embedReferences(list, env(), 'host');
  document.body.append(cards as HTMLElement);
  expect(cards?.querySelectorAll('.quote')).toHaveLength(3);
  const more = cards?.querySelector<HTMLButtonElement>('.refmore');
  expect(more?.textContent).toBe('+2 more posts');
  more?.click();
  expect(cards?.querySelectorAll('.quote')).toHaveLength(5);
  expect(cards?.querySelector('.refmore')).toBeNull();
});

it('does not draw again a post whose card the note already has', () => {
  const { cards } = embedReferences([ref('a', ok('a'))], env(), 'host', new Set(['a']));
  expect(cards).toBeNull();
});

it('reads a post in a sentence as its author and first words, a plain reference as it was', () => {
  const e = env();
  const named = ref('a', ok('a'));
  const [link] = segments([named], e);
  document.body.append(link as Node);
  expect(document.querySelector('.refword')?.textContent).toBe(`${author.name}: Post a`);
  const bare: ReferenceSegment = { k: 'ref', bech32: 'note1zz', text: 'Note · Someone' };
  const [old] = segments([bare], e);
  expect((old as HTMLElement).textContent).toBe('Note · Someone');
});
