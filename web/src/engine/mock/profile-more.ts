import type { ProfileDetailRow, Query } from '../protocol.ts';
import { byHandle } from './people.ts';
import type { World } from './world.ts';
import { mockZap, zapLink } from './zap-acts.ts';

// Explicitly mock view models, never injected into the real engine.
export function profileDetails(w: World, q: Query, owner: string): ProfileDetailRow[] | undefined {
  if (!['relays', 'zaps', 'zaps-sent', 'napplets'].includes(q.show ?? '')) return;
  if (owner !== byHandle('aoi').author.pubkey) return [];
  if (q.show === 'relays')
    return [
      {
        kind: 'profile-detail',
        key: 'relay:1',
        type: 'relay',
        url: 'wss://relay.example.com',
        read: true,
        write: true,
      },
      {
        kind: 'profile-detail',
        key: 'relay:2',
        type: 'relay',
        url: 'wss://read.example.net',
        read: true,
        write: false,
      },
      {
        kind: 'profile-detail',
        key: 'relay:3',
        type: 'relay',
        url: 'wss://write.example.org/nostr',
        read: false,
        write: true,
      },
    ];
  if (q.show === 'napplets')
    return [
      {
        kind: 'profile-detail',
        key: 'mock-napplet',
        type: 'napplet',
        saved: false,
        manifest: {
          id: 'a'.repeat(64),
          createdAt: w.base,
          author: owner,
          kind: 35129,
          identifier: 'rain',
          hash: 'b'.repeat(64),
          title: 'Rain pond',
          description: 'A small pond that ripples in the rain.',
          servers: [],
          required: [],
          optional: [],
          reference: 'naddr1mock',
          source: null,
        },
      },
    ];
  const sent = q.show === 'zaps-sent';
  const first = w.notes[0]?.id ?? 'c'.repeat(64);
  const gone = 'd'.repeat(64);
  const link = (id: string) => {
    const found = zapLink(w, id, q.account ?? '');
    return found ? { eventContext: [found] } : {};
  };
  const act = (handle: string, msat: string, at: number, target: string, comment?: string) =>
    mockZap(
      w,
      { target, comment, actor: byHandle(sent ? 'aoi' : handle).author, msat, at },
      q.account ?? '',
    );
  return [
    {
      kind: 'profile-detail',
      key: 'mock-zap-1',
      type: 'zap',
      amountMsat: '2100000',
      at: w.base - 120000,
      actor: byHandle(sent ? 'kenji' : 'taro').author,
      ...link(first),
      act: act('taro', '2100000', w.base - 120000, first, 'Lovely morning'),
    },
    {
      kind: 'profile-detail',
      key: 'mock-zap-2',
      type: 'zap',
      amountMsat: '21000',
      at: w.base - 1200000,
      actor: byHandle('sakura').author,
      ...link(gone),
      act: act('sakura', '21000', w.base - 1200000, gone),
    },
  ];
}
