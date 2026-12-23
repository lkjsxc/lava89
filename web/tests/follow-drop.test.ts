import { afterEach, expect, it, vi } from 'vitest';
import type { Engine } from '../src/engine/client.ts';
import { createSignal } from '../src/shared/signal.ts';
import { watchFollowDrop } from '../src/views/follow-drop.ts';

afterEach(() => document.body.replaceChildren());
type Drop = { from: number; to: number };
const state = (active: string, drops: Record<string, Drop | undefined>) =>
  ({
    active,
    accounts: Object.entries(drops).map(([pubkey, followDrop]) => ({
      author: { pubkey },
      followDrop,
    })),
  }) as never;
function mount(active: string, drops: Record<string, Drop | undefined>) {
  const accounts = createSignal(state(active, drops));
  const act = vi.fn(async () => ({ ok: true }));
  const open = vi.fn();
  const stop = watchFollowDrop({ accounts, act } as unknown as Engine, document.body, open);
  const card = () => document.querySelector<HTMLElement>('.fdrop');
  return { accounts, act, open, stop, card };
}

it('says both sizes once and opens the recovery', async () => {
  const m = mount('a', { a: { from: 412, to: 2 } });
  expect(m.card()?.querySelector('[role=status]')?.textContent).toBe('');
  await vi.waitFor(() => expect(m.card()?.textContent).toContain('from 412 people to 2'));
  const first = m.card();
  m.accounts.set(state('a', { a: { from: 412, to: 2 } }));
  expect(m.card()).toBe(first);
  m.card()?.querySelector<HTMLElement>('.primary')?.click();
  expect(m.act).toHaveBeenCalledExactlyOnceWith({ a: 'follow-drop.told', as: 'a' });
  expect(m.open).toHaveBeenCalledOnce();
  expect(m.card()).toBeNull();
  // The engine's next summary may still carry it for a moment.
  m.accounts.set(state('a', { a: { from: 412, to: 2 } }));
  expect(m.card()).toBeNull();
  m.stop();
});

it('belongs to the account in use, and goes when the list is whole again', () => {
  const m = mount('b', { a: { from: 90, to: 0 }, b: undefined });
  expect(m.card()).toBeNull();
  m.accounts.set(state('a', { a: { from: 90, to: 0 }, b: undefined }));
  expect(m.card()).not.toBeNull();
  m.accounts.set(state('a', { a: undefined, b: undefined }));
  expect(m.card()).toBeNull();
  m.stop();
});

it('gives the keyboard back to where it was when closed', () => {
  const field = document.body.appendChild(document.createElement('input'));
  field.focus();
  const m = mount('a', { a: { from: 90, to: 2 } });
  expect(document.activeElement).toBe(field);
  const close = m.card()?.querySelector<HTMLElement>('.btn:not(.primary)');
  close?.focus();
  close?.click();
  expect(m.card()).toBeNull();
  expect(document.activeElement).toBe(field);
  m.stop();
});
