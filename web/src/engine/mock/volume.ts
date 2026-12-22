// Mock options past the visible bounds (Post 346645): `volume`, `emoji: 'many-sets'`. Held per world, not shared.
import type { World } from './world.ts';

const worlds = new WeakSet<World>();
export function setVolume(world: World, on: boolean): void {
  if (on) worlds.add(world);
  else worlds.delete(world);
}
export const hasVolume = (world: World): boolean => worlds.has(world);

/** The mock's `emoji: 'many-sets'`: the reader's list names more sets than the engine reads (SubState.limited). */
const manySets = new WeakSet<World>();
export function setManySets(world: World, on: boolean): void {
  if (on) manySets.add(world);
  else manySets.delete(world);
}
export const hasManySets = (world: World): boolean => manySets.has(world);
