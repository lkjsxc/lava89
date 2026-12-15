import type { Action, Author } from '../protocol.ts';
import type { Core } from './engine.ts';
import { followMany } from './follow-packs.ts';
import { byPubkey } from './people.ts';
import type { World } from './world.ts';
export function petname(w: World, me: string, key: string): string {
  return w.state.petnames.get(me)?.get(key) ?? '';
}
export function named(w: World, me: string, a: Author): Author {
  const name = petname(w, me, a.pubkey);
  return name ? { ...a, name, profileName: a.name, emoji: undefined } : a;
}
export function peers(w: World, me: string, key: string): [string, string][] {
  return [...(w.state.petnames.get(me) ?? [])]
    .filter(([k]) => k !== key)
    .map(([k, name]) => [name, byPubkey(k)?.author.name ?? k]);
}
export function setPetname(w: World, me: string, key: string, value: string): boolean {
  const name = value.trim();
  if (!w.state.following.has(key) || Array.from(name).length > 64) return false;
  const names = w.state.petnames.get(me) ?? new Map<string, string>();
  if (name) names.set(key, name);
  else names.delete(key);
  w.state.petnames.set(me, names);
  return true;
}

export function changeContact(
  core: Core,
  me: string,
  action: Extract<Action, { a: 'follow' | 'follow.many' | 'petname.set' }>,
): boolean {
  const w = core.world;
  if (action.as !== me) return false;
  if (action.a === 'follow.many') return followMany(core, me, action);
  if (action.a === 'petname.set') {
    if (!setPetname(w, me, action.pubkey, action.name)) return false;
  } else if (action.on) w.state.following.add(action.pubkey);
  else {
    w.state.following.delete(action.pubkey);
    w.state.petnames.get(me)?.delete(action.pubkey);
  }
  core.resync(undefined, true);
  return true;
}
