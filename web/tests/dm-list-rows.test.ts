import { afterEach, beforeEach, expect, it } from 'vitest';
import { mountMessages } from '../src/views/messages.ts';
import { mountOldMessages } from '../src/views/old-messages.ts';
import { authors, dmEnv, message, OTHER, ROOM } from './dm-ui-fixture.ts';
import { PUBKEY } from './vault-ui-fixture.ts';

beforeEach(() => localStorage.clear());
afterEach(() => document.body.replaceChildren());

it.each([mountMessages, mountOldMessages])(
  '%s redraws a held conversation on a time preference change',
  (mount) => {
    const x = dmEnv({}, 26);
    const stop = mount(x.el, x.env);
    try {
      const archive = mount === mountOldMessages;
      const last = message({
        author: PUBKEY,
        legacy: archive,
        at: Date.now() - 3600000,
        text: 'Tomorrow.',
      });
      const third = 'e'.repeat(64);
      const peers = [OTHER, third];
      const conversation = {
        key: ROOM,
        participants: [PUBKEY, ...peers],
        last,
        unread: archive ? 0 : 2,
        recentAuthors: [third, OTHER],
      };
      x.answer({
        people: [...authors, { pubkey: third, npub: '', name: 'Mika' }],
        conversations: [conversation],
      });
      const row = () => x.el.querySelector<HTMLElement>('.list .chan')!;
      const clock = () => row().querySelector('time')!;
      const title = clock().title;
      expect(clock().textContent).toMatch(/\d\d:\d\d$/);
      expect(row().textContent).toContain('Tomorrow.');
      expect(row().textContent).toContain('Mika');
      expect(
        [...row().querySelectorAll('[data-face]')].map((el) => (el as HTMLElement).dataset.face),
      ).toEqual(archive ? [OTHER] : [third, OTHER]);
      expect(row().querySelector('.cnew')?.textContent).toBe(archive ? undefined : '2');
      const original = row();
      original.focus();
      x.env.settings.patch({ relativeTime: true });
      expect(clock().textContent).toBe('1h');
      expect(clock().title).toBe(title);
      expect(row()).toBe(original);
      expect(document.activeElement).toBe(original);
      row().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(x.open).toHaveBeenCalledWith(
        archive ? 'old-message' : 'message',
        {
          ...(archive ? { conversation: ROOM } : {}),
          participants: peers,
          title: expect.stringContaining('Mika'),
        },
        undefined,
      );
      x.env.settings.patch({ relativeTime: false });
      expect(clock().textContent).toMatch(/\d\d:\d\d$/);
    } finally {
      stop();
      x.dispose();
    }
  },
);
