import { bech32 } from '@scure/base';
import type { EmojiDiscoveryRow, Query } from '../protocol.ts';
import { emojiCatalog } from './emoji-catalog.ts';
import { coordinate, listOf, setRow } from './emoji-lists.ts';
import type { World } from './world.ts';

export {
  MOCK_EXTRA_ADDRESS,
  MOCK_SECOND_ADDRESS,
  MOCK_UNFOLLOWED_ADDRESS,
} from './emoji-catalog.ts';

function naddr(author: string, identifier: string): string | null {
  const d = new TextEncoder().encode(identifier);
  if (d.length > 255) return null;
  const key = (author.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
  const bytes = Uint8Array.from([0, d.length, ...d, 2, 32, ...key, 3, 4, 0, 0, 117, 78]);
  return bech32.encode('naddr', bech32.toWords(bytes), 4096);
}
export function discoveryRows(world: World, q: Query): EmojiDiscoveryRow[] {
  const raw = q.ref ?? q.id;
  const target = raw === undefined ? undefined : coordinate(raw);
  if (raw !== undefined && !target) return [];
  const saved = q.account ? listOf(world, q.account).sets : [];
  return [...emojiCatalog(world)]
    .filter(([address]) => {
      if (target !== undefined) return address === target;
      const author = address.slice(6, 70);
      switch (q.scope?.type) {
        case 'mine':
          return author === q.account;
        case 'author':
          return author === q.scope.pubkey;
        case 'following':
          return Boolean(q.account) && world.state.following.has(author);
        default:
          return true;
      }
    })
    .sort(([, a], [, b]) => b.createdAt - a.createdAt)
    .slice(0, 128)
    .map(([address, entry]) => {
      const row = setRow(world, address);
      return {
        ...row,
        identifier: entry.identifier,
        naddr: naddr(row.author.pubkey, entry.identifier),
        createdAt: entry.createdAt,
        saved: saved.includes(address),
        membershipKnown: true,
        emojis: entry.emojis,
        image: entry.image ?? null,
        description: entry.description ?? null,
        limited: false,
        relays: [],
      };
    });
}
