// A workspace tab under a drag: where it comes from and what a drop does. Activating a tab is presentation, so a
// drop that would only do that moves nothing.
import { type LayoutNode, moveView, paneOfView, type Zone } from 'lava89-tiles';
import { sharedLayout } from 'lava89-tiles/presentation';

export function tabMove(
  root: () => LayoutNode,
  view: string,
  paneId: string,
  set: (next: LayoutNode) => void,
) {
  const next = (to: string, zone: Zone, index?: number): LayoutNode =>
    moveView(root(), view, to, zone, index);
  return {
    source: { paneId, present: () => Boolean(paneOfView(root(), view)) },
    moves: (to: string, zone: Zone, index?: number): boolean =>
      JSON.stringify(sharedLayout(next(to, zone, index))) !== JSON.stringify(sharedLayout(root())),
    onDrop: (to: string, zone: Zone, index?: number): void => set(next(to, zone, index)),
  };
}
