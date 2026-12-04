import type { Engine } from '../engine/client.ts';
import { bundledNappletIdentity, findNapplet } from './napplet-catalog.ts';
import { type NappletTab, nappletAddress } from './napplet-tab-target.ts';

export function sameNapplet(a: NappletTab, b: NappletTab): boolean {
  const left = bundledNappletIdentity(a);
  const right = bundledNappletIdentity(b);
  return Boolean(
    (left.address && left.address === right.address) ||
      (left.eventId && left.eventId === right.eventId) ||
      (left.id && left.id === right.id) ||
      (left.ref && left.ref.toLowerCase() === right.ref?.toLowerCase()),
  );
}

/** Resolve identity in the Worker, retaining the original reference and its relay hints for the runner. */
export async function resolveNappletOpen(
  engine: Engine,
  state: NappletTab,
  signal: AbortSignal,
): Promise<NappletTab> {
  const target = bundledNappletIdentity(state);
  if (!target.ref || target.address) return target;
  const route = /^naddr1/i.test(target.ref) ? 'a' : 'n';
  const check = await engine.act({ a: 'link.check', route, ref: target.ref });
  if (signal.aborted || !check.ok || !check.id) return target;
  if (route === 'a') return { ...target, address: check.id };
  const exact = bundledNappletIdentity({ ...target, eventId: check.id });
  if (exact.address) return exact;
  const found = await findNapplet(engine, target.ref, signal, undefined, check.id);
  return found?.manifest ? { ...exact, address: nappletAddress(found.manifest) } : exact;
}
