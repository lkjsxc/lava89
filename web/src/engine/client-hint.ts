// What the page knows that the engine cannot: which lists are in front, network class, idleness (`Hint`).
import type { Hint } from './protocol.ts';

export function pageHint(o: {
  readonly visible: ReadonlySet<string>;
  readonly owners: ReadonlyMap<string, HTMLElement>;
  readonly watches: Hint['deliveryWatches'];
  readonly idle: boolean;
}): Hint {
  const net = (
    navigator as { connection?: { saveData?: boolean; effectiveType?: Hint['effectiveType'] } }
  ).connection;
  return {
    visibleSubs: [...o.visible],
    deliveryWatches: o.watches,
    focusedSub: [...o.visible].find((id) => o.owners.get(id)?.closest('.pane.cur')),
    pageHidden: document.visibilityState === 'hidden',
    idle: o.idle,
    saveData: net?.saveData === true,
    effectiveType: net?.effectiveType,
    deviceMemory: (navigator as { deviceMemory?: number }).deviceMemory,
  };
}
