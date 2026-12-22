// The mock's `volume` option: lists past the visible bounds (Post 346645). Held per world, so engines never share it.
import type { World } from './world.ts';

const worlds = new WeakSet<World>();
export function setVolume(world: World, on: boolean): void {
  if (on) worlds.add(world);
  else worlds.delete(world);
}
export const hasVolume = (world: World): boolean => worlds.has(world);
