// Posting signed out (owner, 2026-11-29): Post stays in its place, drawn off; a line says a sign-in is needed and
// leads there; a press or the send key says so again; what was written stays and goes on into the reader's Post.
import { afterEach, expect, it, vi } from 'vitest';
import { mountCompose } from '../src/views/compose.ts';
import { holdVisitorDraft, takeVisitorDraft } from '../src/views/visitor-draft.ts';
import { setup } from './wishes-support.ts';

const mounted: (() => void)[] = [];
afterEach(() => {
  for (const dispose of mounted.splice(0)) dispose();
  localStorage.clear();
  document.body.replaceChildren();
});

function visitor() {
  const x = setup();
  x.engine.accounts.set({ active: undefined, accounts: [] } as never);
  x.engine.me = () => '';
  const opened: string[] = [];
  (x.env as { open: unknown }).open = (kind: string) => void opened.push(kind);
  document.body.append(x.el);
  const dispose = mountCompose(x.el, x.env);
  if (dispose) mounted.push(dispose);
  const field = x.el.querySelector('textarea') as HTMLTextAreaElement;
  field.value = 'hello before signing in';
  field.dispatchEvent(new Event('input'));
  const post = x.el.querySelector('.cbar .primary') as HTMLButtonElement;
  return { ...x, field, post, opened };
}

it('keeps Post, drawn off, with a line that leads to sign-in', () => {
  const c = visitor();
  expect(c.post.hidden).toBe(false);
  expect(c.post.getAttribute('aria-disabled')).toBe('true');
  const line = c.el.querySelector('[data-f="signed-out"]') as HTMLElement;
  expect(line.hidden).toBe(false);
  expect(line.closest('[hidden]')).toBeNull();
  expect(c.el.querySelector<HTMLElement>('[data-f="read-only"]')?.hidden).toBe(true);
  line.querySelector('button')?.click();
  expect(c.opened).toEqual(['account']);
});

it('answers a press and the send key with a toast to sign in, and keeps the text', () => {
  const c = visitor();
  c.post.click();
  expect(c.env.layer.querySelector('.toast')?.textContent).toContain('Sign in');
  c.env.layer.replaceChildren();
  c.field.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }),
  );
  c.field.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }),
  );
  expect(c.env.layer.querySelector('.toast')).not.toBeNull();
  expect(c.field.value).toBe('hello before signing in');
  expect(c.act).not.toHaveBeenCalled();
});

it('hands the text over once at sign-in and empties the visitor Post', () => {
  const c = visitor();
  expect(takeVisitorDraft()).toMatchObject({ text: 'hello before signing in' });
  expect(c.field.value).toBe('');
  expect(takeVisitorDraft()).toBeUndefined();
});

it('holds nothing for a signed-in Post', () => {
  const x = setup();
  const dispose = mountCompose(x.el, x.env);
  if (dispose) mounted.push(dispose);
  const field = x.el.querySelector('textarea') as HTMLTextAreaElement;
  field.value = 'mine';
  field.dispatchEvent(new Event('input'));
  expect(takeVisitorDraft()).toBeUndefined();
});

it('prioritizes a shared draft without consuming a visitor draft that was already open', () => {
  const x = setup();
  x.engine.accounts.set({ active: undefined, accounts: [] } as never);
  x.engine.me = () => '';
  const original = document.createElement('textarea');
  const share = document.createElement('textarea');
  original.value = 'older unsent text';
  share.value = 'incoming shared text';
  const offOriginal = holdVisitorDraft(x.env, true, { text: original.value }, original, vi.fn());
  const offShare = holdVisitorDraft(
    x.env,
    true,
    { text: share.value, shared: true },
    share,
    vi.fn(),
  );
  mounted.push(offOriginal, offShare);
  expect(takeVisitorDraft()).toMatchObject({ text: 'incoming shared text' });
  expect(share.value).toBe('');
  expect(original.value).toBe('older unsent text');
});
