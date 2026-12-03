import { afterEach, expect, it, vi } from 'vitest';
import type { AppletEventRow, NappletReactionTarget } from '../src/engine/protocol.ts';
import { createNappletReactions, ownReactionFilters } from '../src/napplets/napplet-reactions.ts';
import { UNDO_MS } from '../src/views/held.ts';
import { PUBKEY, tick, vaultEnv } from './vault-ui-fixture.ts';

const target: NappletReactionTarget = {
  id: 'b'.repeat(64),
  kind: 35129,
  author: 'c'.repeat(64),
  address: `35129:${'c'.repeat(64)}:test`,
};
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  localStorage.clear();
});

it('queries only own reactions on bounded coordinates and event IDs', () => {
  expect(ownReactionFilters(PUBKEY, [target, target])).toEqual([
    { kinds: [7], authors: [PUBKEY], limit: 100, '#a': [target.address] },
    { kinds: [7], authors: [PUBKEY], limit: 100, '#e': [target.id] },
  ]);
});

it('holds publication, removes the same reaction on a different revision, and drops old reads', async () => {
  vi.useFakeTimers();
  const x = vaultEnv({ signer: 'local' }, 27);
  const close = vi.fn();
  const open = vi.fn<typeof x.env.engine.open>().mockReturnValue({
    id: 'fixture',
    near() {},
    window() {},
    visible() {},
    close,
  });
  x.env.engine.open = open;
  const reactions = createNappletReactions(x.env, x.el);
  try {
    x.el.append(reactions.controls(target, 'Tool'));
    await tick();
    expect(open).toHaveBeenCalledOnce();
    const button = x.el.querySelector<HTMLButtonElement>('.napplet-quick')!;
    button.click();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(x.act).not.toHaveBeenCalled();
    button.click();
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(x.act).not.toHaveBeenCalled();
    button.click();
    await vi.advanceTimersByTimeAsync(UNDO_MS);
    expect(x.act).toHaveBeenCalledWith(
      expect.objectContaining({
        a: 'publish',
        as: PUBKEY,
        what: expect.objectContaining({ k: 'nappletReaction', target }),
      }),
    );
    const id = 'd'.repeat(64);
    const row = {
      kind: 'applet-event',
      key: id,
      event: { pubkey: PUBKEY },
      nappletReaction: { id, key: target.address, emoji: '❤️' },
    } as AppletEventRow;
    open.mock.calls[0]![1].rows([row], true, true);
    await tick();
    expect(reactions.pressed({ ...target, id: 'e'.repeat(64) })).toBe(true);
    button.click();
    expect(x.act).toHaveBeenLastCalledWith({
      a: 'publish',
      as: PUBKEY,
      what: { k: 'nappletUnreact', ids: [id] },
    });
    x.accounts.set({ accounts: [] });
    await tick();
    expect(close).toHaveBeenCalledOnce();
    expect(button.getAttribute('aria-pressed')).toBe('false');
  } finally {
    reactions.dispose();
    x.dispose();
  }
});
