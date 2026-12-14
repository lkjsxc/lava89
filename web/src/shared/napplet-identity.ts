// A document mounts one workspace family. The durable authority is its
// account + viewport record. Keep a separate, bounded projection per binding.
import type { NappletTab } from '../napplets/napplet-tab-target.ts';

export type Identity = Pick<NappletTab, 'id' | 'ref' | 'eventId' | 'address' | 'layoutTarget'>;
export type Family = ReturnType<typeof bindNappletFamily>;
let mounted: Family | undefined;
const tab = /^main[1-9]:(?:napplet|applet)(?:~[^:]*)?$/;

export const mountedFamily = () => mounted;
export const identityFamily = (instance: string) => (tab.test(instance) ? mounted : undefined);

export function bindNappletFamily(account: string, scope: string) {
  // One per open napplet tab. Drop on close, prune on a new family tree,
  // release the entire projection on account or viewport replacement.
  const values = new Map<string, Identity>();
  const family = {
    account,
    scope,
    get: (instance: string) => values.get(instance),
    set(instance: string, value?: Identity) {
      if (value) {
        const { id, ref, eventId, address, layoutTarget } = value;
        values.set(instance, { id, ref, eventId, address, layoutTarget });
      } else values.delete(instance);
    },
    retain(instances: ReadonlySet<string>) {
      for (const name of values.keys()) if (!instances.has(name)) values.delete(name);
    },
    close() {
      if (mounted === family) mounted = undefined;
      values.clear();
    },
  };
  mounted = family;
  return family;
}

// All other per-view fields retain their existing storage and ownership.
export function localFields(instance: string, value: object): object {
  if (!identityFamily(instance)) return value;
  const {
    id: _id,
    ref: _ref,
    eventId: _eventId,
    address: _address,
    layoutTarget: _layoutTarget,
    ...local
  } = value as Identity;
  return local;
}
