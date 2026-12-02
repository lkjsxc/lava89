import { bech32 } from '@scure/base';
import type { EmojiDiscoveryRow, Query } from '../protocol.ts';
import { coordinate, DISCOVERY_EXTRA, listOf, setRow } from './emoji-lists.ts';
import { byHandle, EMOJI_SETS, emojiOfSet, SELF } from './people.ts';
import type { World } from './world.ts';

export const MOCK_EXTRA_ADDRESS = `30030:${byHandle('aoi').author.pubkey}:${DISCOVERY_EXTRA.identifier}`;
function naddr(author: string, identifier: string): string {
  const d = new TextEncoder().encode(identifier);
  const key = (author.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
  const bytes = Uint8Array.from([0, d.length, ...d, 2, 32, ...key, 3, 4, 0, 0, 117, 78]);
  return bech32.encode('naddr', bech32.toWords(bytes), 4096);
}
export function discoveryRows(world: World, q: Query): EmojiDiscoveryRow[] {
  const addresses = [
    ...EMOJI_SETS.slice(1).map(([, d]) => `30030:${SELF.author.pubkey}:${d}`),
    MOCK_EXTRA_ADDRESS,
  ];
  const raw = q.ref ?? q.id;
  const target = raw === undefined ? undefined : coordinate(raw);
  if (raw !== undefined && !target) return [];
  const saved = q.account ? listOf(world, q.account).sets : [];
  return addresses
    .filter((address) => target === undefined || address === target)
    .map((address) => {
      const row = setRow(address);
      const identifier = address.slice(71);
      const codes =
        identifier === DISCOVERY_EXTRA.identifier
          ? DISCOVERY_EXTRA.codes
          : (EMOJI_SETS.find(([, d]) => d === identifier)?.[2] ?? []);
      const emojis = codes.map((code) => ({ code, url: emojiOfSet(code, identifier) }));
      return {
        ...row,
        identifier,
        naddr: naddr(row.author.pubkey, identifier),
        createdAt: 1_800_000_000_000 - addresses.indexOf(address) * 1000,
        saved: saved.includes(address),
        membershipKnown: true,
        emojis,
        limited: false,
        relays: [],
      };
    });
}
