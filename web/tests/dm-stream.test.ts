import { afterEach, beforeEach, expect, it } from 'vitest';
import { createDmStream } from '../src/views/dm-stream.ts';
import { dmEnv, message, OTHER, ROOM } from './dm-ui-fixture.ts';
import { PUBKEY, tick } from './vault-ui-fixture.ts';

beforeEach(() => localStorage.clear());
afterEach(() => document.body.replaceChildren());
it('does not request hidden private history and clears an empty-head wait when rows arrive', async () => {
  const x = dmEnv(),
    stream = createDmStream({ env: x.env, account: PUBKEY, peers: [OTHER], changed() {} });
  try {
    await tick();
    expect(x.sent.find((m) => m.t === 'dm.open')).toMatchObject({
      query: { participants: [OTHER], limit: 100 },
    });
    x.answer({ conversation: ROOM, more: true });
    x.visible.set(false);
    stream.more();
    expect(x.sent.some((m) => m.t === 'dm.more')).toBe(false);
    expect(stream.loading()).toBe(false);
    x.visible.set(true);
    stream.more();
    expect(stream.loading()).toBe(true);
    x.answer({ conversation: ROOM, messages: [message()], more: true });
    expect(stream.loading()).toBe(false);
    stream.more();
    expect(x.sent.filter((m) => m.t === 'dm.open').at(-1)).toMatchObject({
      query: { before: message().id, limit: 100 },
    });
  } finally {
    stream.dispose();
    x.dispose();
  }
});
it('acknowledges cached history from the Seen request without marking newer arrivals read', async () => {
  const x = dmEnv(),
    stream = createDmStream({ env: x.env, account: PUBKEY, peers: [OTHER], changed() {} });
  try {
    await tick();
    const head = x.sent.find((m) => m.t === 'dm.open');
    if (head?.t !== 'dm.open') throw new Error('missing private head');
    x.answer({ conversation: ROOM, messages: [message({ at: 1000 })], more: true }, head.sub);
    stream.more();
    const old = message({ id: 'e'.repeat(64), at: 500 });
    x.answer({ conversation: ROOM, messages: [old] });
    const acknowledged = stream.rows().map((row) => row.id);
    const incoming = message({ id: 'f'.repeat(64), at: 2000 });
    x.answer(
      { conversation: ROOM, messages: [incoming, message({ at: 1000 })], more: true },
      head.sub,
    );
    stream.ackSeen(acknowledged);
    expect(stream.known(old.id)?.unread).toBe(false);
    expect(stream.known(message().id)?.unread).toBe(false);
    expect(stream.known(incoming.id)?.unread).toBe(true);
  } finally {
    stream.dispose();
    x.dispose();
  }
});

it.each([false, true])(
  'pages past a byte budget and holds the mounted page on arrivals (archive %s)',
  async (archive) => {
    const x = dmEnv({}, 26);
    let anchor = '';
    const stream = createDmStream({
      env: x.env,
      account: PUBKEY,
      peers: [OTHER],
      anchor: () => anchor,
      ...(archive ? { archive: { conversation: ROOM } } : {}),
      changed() {},
    });
    const retentionBytes = 1_200_000;
    const id = (i: number) => i.toString(16).padStart(64, '0');
    const page = (n: number) =>
      Array.from({ length: 100 }, (_, i) =>
        message({ id: id(n - i), at: 1000, legacy: archive, retainedBytes: 2000 }),
      );
    try {
      await tick();
      const head = x.sent.find((m) => m.t === 'dm.open');
      if (head?.t !== 'dm.open') throw new Error('missing private head');
      for (let n = 8200; n > 0; n -= 100) {
        if (n !== 8200) {
          anchor = id(n + 50);
          stream.more();
          expect(x.sent.filter((m) => m.t === 'dm.open').at(-1)).toMatchObject({
            t: 'dm.open',
            query: { before: id(n + 1), beforeAt: 1000 },
          });
        }
        x.answer({ conversation: ROOM, retentionBytes, messages: page(n), more: n > 100 });
        expect(stream.rows().length).toBeLessThanOrEqual(600);
        expect(stream.rows().at(-1)?.id).toBe(id(n - 99));
        if (anchor) expect(stream.known(anchor)).toBeDefined();
      }
      anchor = id(51);
      x.answer({ conversation: ROOM, retentionBytes, messages: page(8300), more: true }, head.sub);
      expect(stream.rows()).toHaveLength(600);
      expect(stream.rows()[0]?.id).toBe(id(8300));
      expect(
        stream
          .rows()
          .slice(-100)
          .map((m) => m.id),
      ).toEqual(page(100).map((m) => m.id));
      anchor = id(8300);
      x.answer({ conversation: ROOM, retentionBytes, messages: page(8400), more: true }, head.sub);
      expect(stream.known(anchor)).toBeDefined();
      expect(stream.snapshot()?.more).toBe(true);
      x.answer(
        {
          conversation: ROOM,
          retentionBytes,
          messages: page(8400).map((m) => ({ ...m, retainedBytes: 6000 })),
        },
        head.sub,
      );
      expect(stream.rows()).toHaveLength(400);
      expect(stream.known(anchor)).toBeDefined();
    } finally {
      stream.dispose();
      x.dispose();
    }
  },
);
