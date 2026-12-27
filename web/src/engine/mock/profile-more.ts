import type { ProfileDetailRow, Query } from '../protocol.ts';
import { byHandle } from './people.ts';
import type { World } from './world.ts';
import { mockZap } from './zap-acts.ts';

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
      snippet: 'A quiet morning on the timeline.',
      noteId: 'c'.repeat(64),
      act: act('taro', '2100000', w.base - 120000, 'c'.repeat(64), 'Lovely morning'),
    },
    {
      kind: 'profile-detail',
      key: 'mock-zap-2',
      type: 'zap',
      amountMsat: '21000',
      at: w.base - 1200000,
      actor: byHandle('sakura').author,
      snippet: '今日もおつかれさま。',
      noteId: 'd'.repeat(64),
      act: act('sakura', '21000', w.base - 1200000, 'd'.repeat(64)),
    },
  ];
}
