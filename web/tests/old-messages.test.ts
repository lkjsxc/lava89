import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ToEngine } from '../src/engine/protocol.ts';
import { saveViewState } from '../src/shared/view-state.ts';
import { mountMessages } from '../src/views/messages.ts';
import { mountOldMessage } from '../src/views/old-message.ts';
import { mountOldMessages } from '../src/views/old-messages.ts';
import { authors, dmEnv, message, OTHER, ROOM } from './dm-ui-fixture.ts';
import { PUBKEY, tick } from './vault-ui-fixture.ts';

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
const old = message({ legacy: true, unread: false, text: 'An old NIP-04 line.' });
const opened = (sent: readonly ToEngine[]) =>
  sent.filter((m): m is Extract<ToEngine, { t: 'dm.open' }> => m.t === 'dm.open');

it('offers the archive inside Messages only on an engine that serves it', async () => {
  for (const [version, shown] of [
    [8, false],
    [26, true],
  ] as const) {
    const x = dmEnv({}, version),
      stop = mountMessages(x.el, x.env);
    try {
      await tick();
      const entry = x.el.querySelector<HTMLElement>('.dm-old-entry');
      expect(entry?.hidden).toBe(!shown);
      if (shown) {
        entry?.click();
        expect(vi.mocked(x.env.open).mock.calls[0]?.[0]).toBe('old-messages');
      }
    } finally {
      stop();
      x.dispose();
    }
  }
});
it('lists old rooms read-only with no unread and opens one by its key', async () => {
  const x = dmEnv({}, 26),
    stop = mountOldMessages(x.el, x.env);
  try {
    await tick();
    expect(opened(x.sent).at(-1)?.query).toEqual({ account: PUBKEY, archive: true });
    x.answer({
      people: authors,
      conversations: [{ key: ROOM, participants: [PUBKEY, OTHER], last: old, unread: 0 }],
    });
    expect(x.el.textContent).toContain('An old NIP-04 line.');
    expect(x.el.textContent).toContain('Read-only.');
    expect(x.el.querySelector('input, textarea, .cnew, .unread')).toBeNull();
    x.el.querySelector<HTMLElement>('.chan')?.click();
    expect(x.env.open).toHaveBeenCalledWith(
      'old-message',
      { conversation: ROOM, participants: [OTHER], title: 'Other person' },
      { background: false, split: false },
    );
  } finally {
    stop();
    x.dispose();
  }
});
it('reads one old room without compose, reply or seen controls', async () => {
  const x = dmEnv({}, 26);
  saveViewState(x.env.instance, { conversation: ROOM, participants: [OTHER] });
  const stop = mountOldMessage(x.el, x.env);
  try {
    await tick();
    await tick();
    expect(opened(x.sent).at(-1)?.query).toMatchObject({
      account: PUBKEY,
      archive: true,
      conversation: ROOM,
    });
    expect(opened(x.sent).at(-1)?.query.participants).toBeUndefined();
    x.answer({ people: authors, conversation: ROOM, messages: [old] });
    expect(x.el.textContent).toContain('An old NIP-04 line.');
    expect(x.el.textContent).toContain('Read-only.');
    expect(x.el.querySelector('textarea, .dm-compose, .dm-tools [title="Reply"]')).toBeNull();
    expect(x.el.querySelector('.dm-legacy, .unread')).toBeNull();
    x.el.dispatchEvent(new Event('scroll'));
    await tick();
    expect(x.act).not.toHaveBeenCalled();
  } finally {
    stop();
    x.dispose();
  }
});
