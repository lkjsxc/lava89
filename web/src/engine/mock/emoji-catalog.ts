// One catalog for mock discovery, set membership, and the picker.
import type { EmojiSetDraft, EmojiSetMutation, Failure } from '../protocol.ts';
import { byHandle, EMOJI_SETS, emojiOfSet, SELF } from './people.ts';
import type { World } from './world.ts';

type Entry = EmojiSetDraft & { identifier: string; createdAt: number };
const catalogs = new WeakMap<World, Map<string, Entry>>();
const aoi = byHandle('aoi').author.pubkey;
const yuki = byHandle('yuki').author.pubkey;
export const MOCK_EXTRA_ADDRESS = `30030:${aoi}:cats`;
export const MOCK_SECOND_ADDRESS = `30030:${aoi}:cats-more`;
export const MOCK_UNFOLLOWED_ADDRESS = `30030:${yuki}:garden`;
function fixture(
  title: string,
  identifier: string,
  codes: readonly string[],
  createdAt: number,
): Entry {
  return {
    title,
    identifier,
    emojis: codes.map((code) => ({ code, url: emojiOfSet(code, identifier) })),
    createdAt,
  };
}
export function emojiCatalog(world: World): Map<string, Entry> {
  let catalog = catalogs.get(world);
  if (!catalog) {
    catalog = new Map();
    for (const [title, identifier, codes] of EMOJI_SETS.slice(1)) {
      catalog.set(
        `30030:${SELF.author.pubkey}:${identifier}`,
        fixture(title, identifier, codes, 1_800_000_000_000 - catalog.size * 1000),
      );
    }
    catalog.set(
      MOCK_EXTRA_ADDRESS,
      fixture('Cats', 'cats', ['cat-wave', 'cat-sleep'], 1_799_999_998_000),
    );
    catalog.set(
      MOCK_SECOND_ADDRESS,
      fixture('More cats', 'cats-more', ['cat-sleep'], 1_799_999_997_000),
    );
    catalog.set(
      MOCK_UNFOLLOWED_ADDRESS,
      fixture('Garden', 'garden', ['sakura'], 1_799_999_996_000),
    );
    catalogs.set(world, catalog);
  }
  return catalog;
}
const byteLength = (s: string) => new TextEncoder().encode(s).length;
function validUrl(value: string): boolean {
  if (byteLength(value) > 2048) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}
function validIdentifier(id: string): boolean {
  return Boolean(id) && byteLength(id) <= 256;
}
export function changeEmojiCatalog(
  world: World,
  account: string,
  change: EmojiSetMutation['change'],
  resolve: (ref: string) => string | undefined,
): Failure['code'] | undefined {
  const catalog = emojiCatalog(world);
  if (change.type === 'delete') {
    const address = resolve(change.reference);
    if (!address) return 'invalid-emoji-set';
    if (!address.startsWith(`30030:${account}:`)) return 'read-only';
    catalog.delete(address);
    return;
  }
  const draft = change.draft;
  const title = draft.title.trim();
  if (!title || byteLength(title) > 256) return 'invalid-emoji-set';
  let identifier = draft.identifier;
  if (identifier === undefined) {
    const slug =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '-')
        .slice(0, 64)
        .replace(/^-+|-+$/g, '') || 'emoji-set';
    let n = 0;
    do {
      identifier = `${slug}-mock-${n++}`;
    } while (catalog.has(`30030:${account}:${identifier}`) && n < 64);
    if (catalog.has(`30030:${account}:${identifier}`)) return 'too-large';
  }
  if (!validIdentifier(identifier)) return 'invalid-emoji-set';
  if (draft.emojis.length > 400 || byteLength(draft.description ?? '') > 4096) return 'too-large';
  if (draft.image && !validUrl(draft.image)) return 'invalid-emoji';
  const codes = new Set<string>();
  for (const emoji of draft.emojis) {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(emoji.code) || !validUrl(emoji.url)) return 'invalid-emoji';
    if (codes.has(emoji.code)) return 'emoji-duplicate';
    codes.add(emoji.code);
  }
  const address = `30030:${account}:${identifier}`;
  if (!catalog.has(address) && catalog.size >= 256) return 'too-large';
  const createdAt = Math.max(
    1_800_000_001_000,
    ...[...catalog.values()].map((entry) => entry.createdAt + 1000),
  );
  catalog.set(address, { ...draft, title, identifier, createdAt });
}
