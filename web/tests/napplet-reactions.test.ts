import { afterEach, expect, it, vi } from 'vitest';
import type { AppletEventRow, NappletReactionTarget } from '../src/engine/protocol.ts';
import { ownReactionFilters } from '../src/napplets/napplet-reaction-target.ts';
import { createNappletReactions } from '../src/napplets/napplet-reactions.ts';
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

it('publishes immediately, removes the same reaction on a different revision, and drops old reads', async () => {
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
    const id = 'd'.repeat(64);
    x.act.mockResolvedValueOnce({ t: 'result', req: 'reaction', ok: true, id });
    button.click();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(x.act).toHaveBeenCalledOnce();
    button.click();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(x.act).toHaveBeenCalledOnce();
    expect(x.act).toHaveBeenCalledWith(
      expect.objectContaining({
        a: 'publish',
        as: PUBKEY,
        what: expect.objectContaining({ k: 'nappletReaction', target }),
      }),
    );
    await tick();
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.hasAttribute('aria-busy')).toBe(false);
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
