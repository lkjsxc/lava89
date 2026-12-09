import { afterEach, expect, it, vi } from 'vitest';
import { byHandle } from '../src/engine/mock/people.ts';
import { expandMentions, mentionTags } from '../src/engine/mock/signer-note.ts';
import type { Mention } from '../src/engine/protocol.ts';
import { composeDraft, restoredDraft } from '../src/views/compose-draft.ts';
import { createMentions } from '../src/views/compose-mentions.ts';
import { setup } from './wishes-support.ts';

afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
});

it.each(['click', 'keyboard'])(
  'inserts the selected mention via %s and preserves its UTF-16 range',
  async (method) => {
    const x = setup();
    const area = document.createElement('textarea');
    const state: { mentions?: Mention[] } = {};
    const picker = createMentions(area, x.env, state, vi.fn());
    x.el.append(picker.el, picker.preview);
    area.value = '😀 @lic';
    area.setSelectionRange(area.value.length, area.value.length);
    area.dispatchEvent(new Event('input'));
    await Promise.resolve();
    const option = x.el.querySelector<HTMLButtonElement>('[role="option"]')!;
    expect(option).toBeTruthy();
    if (method === 'click') option.click();
    else area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    expect(area.value).toBe('😀 @Alice ');
    expect(state.mentions).toEqual([{ start: 3, end: 9, label: '@Alice', pubkey: x.engine.me() }]);
    area.setRangeText('Hi ', 0, 0, 'end');
    area.dispatchEvent(new Event('input'));
    expect(state.mentions?.[0]?.start).toBe(6);
    area.setRangeText('x', 8, 9, 'end');
    area.dispatchEvent(new Event('input'));
    expect(state.mentions).toEqual([]);
    picker.dispose();
  },
);

it('expands the selected name for posts and replies, with a single content-derived p tag', () => {
  const author = byHandle('lena').author;
  const label = '@Lena Fischer';
  const text = `😀 ${label} ${label}`;
  for (const replyTo of [undefined, 'parent']) {
    const draft = composeDraft(
      {
        replyTo,
        mentions: [3, 4 + label.length].map((start) => ({
          start,
          end: start + label.length,
          label,
          pubkey: author.pubkey,
        })),
      },
      text,
      [],
    );
    const content = expandMentions(draft);
    expect(content).toBe(`😀 nostr:${author.npub} nostr:${author.npub}`);
    expect(mentionTags(draft)).toEqual([['p', author.pubkey]]);
    expect(draft.replyTo).toBe(replyTo);
    expect(mentionTags({ ...draft, text: 'edited text' })).toEqual([]);
  }
});

it('shows loading immediately, settles delayed rows and ignores superseded responses', async () => {
  vi.useFakeTimers();
  const x = setup();
  const area = document.createElement('textarea');
  const picker = createMentions(area, x.env, {}, vi.fn());
  x.el.append(picker.el);
  const menu = x.el.querySelector<HTMLElement>('.mention-menu')!;
  const type = (value: string) => {
    area.value = value;
    area.setSelectionRange(value.length, value.length);
    area.dispatchEvent(new Event('input'));
  };
  const loading = () => expect(menu.textContent).toContain('Loading…');
  try {
    type('@ali');
    loading();
    const stale = x.requests[0]!.handlers;
    await vi.advanceTimersByTimeAsync(2000);
    expect(menu.textContent).toContain('Alice');
    expect(menu.textContent).not.toContain('Loading…');
    type('@unknown');
    loading();
    stale.rows([], true, true);
    loading();
    const current = x.requests.at(-1)!.handlers;
    current.rows([], true, true);
    expect(menu.textContent).toContain('unknown');
    expect(menu.textContent).not.toContain('Loading…');
    type('');
    current.rows([], true, true);
    expect(menu.hidden).toBe(true);
    type('@other');
    const dismissed = x.requests.at(-1)!.handlers;
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    dismissed.rows([], true, true);
    expect(menu.hidden).toBe(true);
    type('@error');
    x.requests.at(-1)!.handlers.state?.({ phase: 'failed', relaysAsked: 1, relaysAnswered: 0 });
    expect(menu.textContent).toContain('Search failed. Keep typing to try again.');
  } finally {
    picker.dispose();
    vi.useRealTimers();
  }
});

it('keeps pasted text unchanged, selects explicitly, dedupes, restores and clears the choice', async () => {
  const x = setup();
  const area = document.createElement('textarea');
  const state: { mentions?: Mention[] } = {};
  const save = vi.fn();
  const address = `npub1${'q'.repeat(58)}`;
  const text = `😀 ${address} nostr:${address}`;
  area.value = text;
  const picker = createMentions(area, x.env, state, save);
  x.el.append(picker.el, picker.preview);
  await Promise.resolve();
  const toggle = () => x.el.querySelector<HTMLButtonElement>('.mention-address-toggle')!;
  expect(toggle().textContent).toBe('Mention');
  expect(mentionTags(composeDraft(state, text, []))).toEqual([]);
  toggle().click();
  expect(area.value).toBe(text);
  expect(state.mentions).toHaveLength(2);
  expect(mentionTags(composeDraft(state, text, []))).toEqual([['p', x.engine.me()]]);
  expect(toggle().textContent).toBe('Don’t mention');
  const saved = restoredDraft({}, composeDraft(state, text, []));
  expect(saved.mentions).toEqual(state.mentions);
  expect(save).toHaveBeenCalled();
  toggle().click();
  expect(state.mentions).toEqual([]);
  expect(toggle().textContent).toBe('Mention');
  picker.dispose();
});
