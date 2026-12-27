// Exact identities for synthetic acts. A world owns the registry; ordinary notes
// remain in byId and never receive mutations addressed to these separate IDs.
import type { ActRef, Author, Publish } from '../protocol.ts';
import { addReaction, type React, removeReaction } from './reactions.ts';
import { idOf, type World } from './world.ts';

type Emoji = ActRef['emoji'];
type Entry = {
  id: string;
  reactions: Map<string, Map<string, React>>;
  reposters: Set<string>;
};
const registries = new WeakMap<
  World,
  { entries: Map<string, Entry>; ids: Map<string, Entry>; serial: number }
>();
function registry(world: World) {
  let value = registries.get(world);
  if (!value) {
    value = { entries: new Map(), ids: new Map(), serial: 1_000_000 };
    registries.set(world, value);
  }
  return value;
}

export function mockAct(
  world: World,
  target: string,
  actor: Author,
  eventKind: ActRef['eventKind'],
  me: string,
  emoji?: Emoji,
  at = 0,
): ActRef {
  const r = registry(world);
  const key = JSON.stringify([target, actor.pubkey, eventKind, emoji?.emoji, emoji?.url, at]);
  let entry = r.entries.get(key);
  if (!entry) {
    // Bound by the mock session; dropping an old identity gives a truthful miss.
    if (r.entries.size >= 16000) {
      const old = r.entries.keys().next().value;
      if (old !== undefined) {
        r.ids.delete(r.entries.get(old)!.id);
        r.entries.delete(old);
      }
    }
    entry = { id: idOf(r.serial++), reactions: new Map(), reposters: new Set() };
    r.entries.set(key, entry);
    r.ids.set(entry.id, entry);
  }
  const reactions = new Map<string, React>();
  for (const [account, chips] of entry.reactions) {
    for (const [key, chip] of chips) {
      const previous = reactions.get(key);
      reactions.set(key, {
        ...chip,
        count: (previous?.count ?? 0) + chip.count,
        mine: account === me || !!previous?.mine,
      });
    }
  }
  return {
    id: legacy ? '' : entry.id,
    eventKind,
    ...(at ? { at } : {}),
    type: eventKind === 7 ? 'reaction' : eventKind === 9735 ? 'zap' : 'repost',
    actor,
    emoji,
    counts: {
      reactions: [...reactions.values()].reduce((sum, chip) => sum + chip.count, 0),
      reposts: entry.reposters.size,
    },
    reactions: [...reactions].map(([key, chip]) => ({ ...chip, emoji: chip.emoji ?? key })),
    mine: { own: actor.pubkey === me, reposted: entry.reposters.has(me) },
  };
}

/** Mock only: what was published to an act's exact id, newest last (bound 200), for the browser checks to read. */
export const actLog: string[] = [];
/** Mock only (`mock.legacyActs`): rows as an old cache gave them, with no exact act id. */
let legacy = false;
export const setLegacyActs = (on: boolean): void => void (legacy = on);
// The mock runs in a Worker: each entry is also broadcast, for a page that listens (the browser checks).
const logChannel =
  typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('lava89-act-log');

export function mutateAct(
  world: World,
  me: string,
  what: Extract<Publish, { k: 'reaction' | 'repost' | 'delete' }>,
): boolean {
  const entry = registry(world).ids.get(what.id);
  if (!entry) return false;
  // A reaction also names its emoji (and a custom one's picture), so a check can tell which reaction was sent.
  const said = what.k === 'reaction' ? ` ${what.emoji}${what.url ? ` ${what.url}` : ''}` : '';
  actLog.push(`${what.k}${what.k === 'delete' ? `:${what.of}` : ''} ${what.id}${said}`);
  if (actLog.length > 200) actLog.shift();
  logChannel?.postMessage(actLog.at(-1));
  if (what.k === 'repost') entry.reposters.add(me);
  else if (what.k === 'delete' && what.of === 'repost') {
    if (!entry.reposters.delete(me)) return false;
  } else if (what.k === 'reaction') {
    const reactions = entry.reactions.get(me) ?? new Map<string, React>();
    addReaction(reactions, what);
    entry.reactions.set(me, reactions);
  } else if (what.k === 'delete' && what.of === 'reaction') {
    const reactions = entry.reactions.get(me);
    if (!reactions) return false;
    const before = reactions.size;
    removeReaction(reactions, what);
    if (before === reactions.size) return false;
    if (!reactions.size) entry.reactions.delete(me);
  } else return false;
  return true;
}
