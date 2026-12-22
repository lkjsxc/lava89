// Account-owned fixtures for custom emoji management. Real validation and publishing live in Core.
import { bech32 } from '@scure/base';
import {
  type Action,
  EMOJI_ROWS,
  type Emoji,
  type EmojiEdit,
  type EmojiRow,
  type EmojiSetRow,
  type EmojiUsage,
  type Failure,
  type ToEngine,
} from '../protocol.ts';
import { emojiTile } from './art.ts';
import { changeEmojiCatalog, emojiCatalog } from './emoji-catalog.ts';
import type { Core } from './engine.ts';
import { byPubkey, EMOJI, EMOJI_SETS, emojiKey, SELF } from './people.ts';
import { hasVolume } from './volume.ts';
import type { World } from './world.ts';

type List = { own: Emoji[]; sets: string[]; id?: string };
const worlds = new WeakMap<World, Map<string, List>>();
export function listOf(world: World, account: string): List {
  let lists = worlds.get(world);
  if (!lists) worlds.set(world, (lists = new Map()));
  let list = lists.get(account);
  if (!list) {
    if (lists.size >= 32) lists.delete(lists.keys().next().value!);
    list = {
      own: world.customEmoji
        ? (EMOJI_SETS[0]?.[2] ?? []).map((code) => ({ code, url: EMOJI[code] ?? '' }))
        : [],
      sets: world.customEmoji
        ? EMOJI_SETS.slice(1).map(([, d]) => `30030:${SELF.author.pubkey}:${d}`)
        : [],
    };
    lists.set(account, list);
  }
  return list;
}
export function coordinate(reference: string): string | undefined {
  if (reference.length > 4096) return;
  let value = reference.trim().replace(/^nostr:/, '');
  if (/^https?:\/\//.test(value)) {
    try {
      const url = new URL(value);
      if (url.hostname !== 'lkjstr.lkjsxc.com' && url.hostname !== 'lava89.lkjsxc.com') return;
      value = decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) ?? '');
    } catch {
      return;
    }
  }
  if (
    /^30030:[a-f0-9]{64}:.+$/s.test(value) &&
    new TextEncoder().encode(value.slice(71)).length <= 256
  )
    return value;
  try {
    const decoded = bech32.decode(value as `${string}1${string}`, 4096);
    if (decoded.prefix !== 'naddr') return;
    const bytes = bech32.fromWords(decoded.words);
    const parts = new Map<number, Uint8Array>();
    for (let i = 0; i < bytes.length; ) {
      const type = bytes[i++];
      const size = bytes[i++];
      if (type === undefined || size === undefined || i + size > bytes.length) return;
      if (!parts.has(type)) parts.set(type, bytes.slice(i, i + size));
      i += size;
    }
    const author = parts.get(2);
    const kind = parts.get(3);
    const identifier = parts.get(0);
    if (author?.length !== 32 || kind?.length !== 4 || !identifier?.length) return;
    if (new DataView(kind.buffer, kind.byteOffset, 4).getUint32(0) !== 30030) return;
    const name = new TextDecoder('utf-8', { fatal: true }).decode(identifier);
    return `30030:${[...author].map((n) => n.toString(16).padStart(2, '0')).join('')}:${name}`;
  } catch {
    return;
  }
}
export function setRow(world: World, address: string): EmojiSetRow {
  const [, author = '', ...tail] = address.split(':');
  const identifier = tail.join(':');
  const found = emojiCatalog(world).get(address);
  const preview = found?.emojis ?? [];
  return {
    kind: 'emojiSet',
    key: `emoji-set:${address}`,
    address,
    title: found?.title || identifier,
    author: byPubkey(author)?.author ?? { pubkey: author, npub: `npub1${author}`, name: '' },
    count: preview.length,
    preview: preview.slice(0, 8),
    available: Boolean(found),
  };
}
export function emojiRows(
  world: World,
  account: string,
  managed = false,
): (EmojiRow | EmojiSetRow)[] {
  if (!account) return [];
  const list = listOf(world, account);
  const own = list.own.map(
    (emoji): EmojiRow => ({
      kind: 'emoji',
      ...emoji,
      key: emojiKey(`10030:${account}:`, emoji.code, emoji.url),
      source: `10030:${account}:`,
      set: '',
    }),
  );
  return [
    ...own,
    ...list.sets.flatMap((address) => {
      const row = setRow(world, address);
      if (managed) return [row] as (EmojiRow | EmojiSetRow)[];
      const emoji = emojiCatalog(world).get(address)?.emojis ?? [];
      return emoji.map(
        (entry): EmojiRow => ({
          kind: 'emoji',
          key: emojiKey(address, entry.code, entry.url),
          source: address,
          set: row.title,
          address,
          ...entry,
        }),
      );
    }),
    ...(hasVolume(world) && !managed ? volumeRows() : []),
  ].slice(0, managed ? 432 : EMOJI_ROWS);
}
const VOLUME_SET = `30030:${'9'.repeat(64)}:big`;
/** One large published set, past the engine's picker bound, cut as the engine cuts it. */
const volumeRows = (): EmojiRow[] =>
  Array.from({ length: 4200 }, (_, i): EmojiRow => {
    const url = emojiTile(String.fromCodePoint(0x4e00 + i), (i * 37) % 360);
    return {
      kind: 'emoji',
      key: emojiKey(VOLUME_SET, `big${i}`, url),
      code: `big${i}`,
      url,
      source: VOLUME_SET,
      set: 'Big set',
    };
  });
export function editEmojiList(core: Core, action: EmojiEdit): Failure['code'] | undefined {
  if (action.as !== core.me()) return 'read-only';
  const list = listOf(core.world, action.as);
  if (action.change.type === 'emoji') {
    const { code, url, address } = action.change;
    if (
      !/^[a-zA-Z0-9_-]{1,64}$/.test(code) ||
      (!url.startsWith('data:image/') &&
        !url.startsWith('blob:') &&
        !/^https:\/\/[^\s]+$/.test(url))
    )
      return 'invalid-emoji';
    const at = list.own.findIndex((item) => item.code === code && item.url === url);
    if (action.on && at >= 0) return 'emoji-duplicate';
    if (action.on && list.own.length >= 400) return 'too-large';
    if (at >= 0) list.own.splice(at, 1);
    if (action.on) list.own.push({ code, url, ...(address ? { address } : {}) });
  } else {
    const address = coordinate(action.change.reference);
    if (!address) return 'invalid-emoji-set';
    const at = list.sets.indexOf(address);
    if (action.on && at >= 0) return 'emoji-duplicate';
    if (action.on && list.sets.length >= 32) return 'too-large';
    if (at >= 0) list.sets.splice(at, 1);
    if (action.on) list.sets.push(address);
  }
  core.resync(
    (query) =>
      query.source === 'emoji' || query.source === 'emoji-list' || query.source === 'emoji-sets',
    true,
  );
}
export function emojiSigned(core: Core, account: string, id: string, retry = false): boolean {
  const list = listOf(core.world, account);
  if (retry) return list.id === id;
  list.id = id;
  return true;
}
export function emojiHistory(core: Core, account: string): EmojiUsage[] {
  if (!account || account !== SELF.author.pubkey) return [];
  const usage = new Map<string, EmojiUsage>();
  for (const note of core.world.notes.slice(0, 500)) {
    for (const reaction of note.reactions.values()) {
      if (!reaction.mine || !reaction.emoji || ['+', '-'].includes(reaction.emoji)) continue;
      const source = reaction.url ? reaction.address || `10030:${account}:` : undefined;
      const key = JSON.stringify([reaction.emoji, reaction.url, source]);
      const old = usage.get(key);
      usage.set(key, {
        emoji: reaction.emoji,
        url: reaction.url,
        address: reaction.address,
        source,
        set: reaction.set,
        n: (old?.n ?? 0) + 1,
        at: Math.max(old?.at ?? 0, note.at),
      });
    }
  }
  return [...usage.values()].sort((a, b) => b.at - a.at).slice(0, 48);
}

/** Mock-only execution uses the same delivery progression as every other public list action. */
export function emojiAction(
  core: Core,
  req: string,
  action: Action,
  deliver: (req: string, extra?: { id?: string }, after?: undefined, late?: number) => void,
  fail: (req: string, code: Failure['code']) => void,
): boolean {
  if (action.a !== 'emoji.edit' && action.a !== 'emoji.retry' && action.a !== 'emoji.set')
    return false;
  if (action.as !== core.me() || !core.profileWritable()) {
    fail(req, 'read-only');
    return true;
  }
  if (action.a === 'emoji.set') {
    const error = changeEmojiCatalog(core.world, action.as, action.change, coordinate);
    if (error) {
      fail(req, error);
      return true;
    }
    core.resync(
      (q) => q.source === 'emoji' || q.source === 'emoji-list' || q.source === 'emoji-sets',
      true,
    );
    const id = `emoji-set-${req}`;
    core.post({ t: 'publish.signed', req, id });
    const draft = action.change.type === 'save' ? action.change.draft : undefined;
    const slow = core.slow && draft?.title.includes(core.slow.when) ? core.slow.relays : 0;
    deliver(req, { id }, undefined, slow);
    return true;
  }
  if (action.a === 'emoji.edit') {
    const error = editEmojiList(core, action);
    if (error) {
      fail(req, error);
      return true;
    }
  }
  const id = action.a === 'emoji.retry' ? action.id : `emoji-${req}`;
  if (!emojiSigned(core, action.as, id, action.a === 'emoji.retry')) {
    fail(req, 'stale-list');
    return true;
  }
  core.post({ t: 'publish.signed', req, id });
  deliver(req, { id });
  return true;
}

/** History is immediate in the mock; the Worker owns real cache and lookup lifetimes. */
export function emojiHistoryInput(core: Core, msg: ToEngine): boolean {
  if (msg.t === 'emoji.history.close') return true;
  if (msg.t !== 'emoji.history') return false;
  core.post({
    t: 'emoji.history',
    req: msg.req,
    account: msg.account,
    picks: emojiHistory(core, msg.account),
    refreshedAt: core.now(),
    pending: false,
  });
  return true;
}
