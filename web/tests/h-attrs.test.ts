import { expect, it } from 'vitest';
import { h } from '../src/shared/h.ts';

it('writes false for enumerated attributes, so a face image is not natively draggable', () => {
  const img = h('img', { alt: '', draggable: false });
  expect(img.getAttribute('draggable')).toBe('false');
  expect(h('img', { draggable: true }).getAttribute('draggable')).toBe('true');
  expect(h('input', { spellcheck: false }).getAttribute('spellcheck')).toBe('false');
  expect(h('div', { contenteditable: false }).getAttribute('contenteditable')).toBe('false');
});

it('keeps presence semantics for boolean attributes and words for ARIA states', () => {
  expect(h('div', { hidden: false }).hasAttribute('hidden')).toBe(false);
  expect(h('div', { hidden: true }).getAttribute('hidden')).toBe('');
  expect(h('button', { 'aria-pressed': false }).getAttribute('aria-pressed')).toBe('false');
});
