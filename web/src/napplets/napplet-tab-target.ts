import type { NappletManifest } from '../engine/protocol.ts';
import type { Key } from '../shared/i18n.ts';
import { type Family, identityFamily, mountedFamily } from '../shared/napplet-identity.ts';
import { kv } from '../shared/storage.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';

export const bundledNappletTitles = { clock: 'napplet.clock' } as const satisfies Record<
  string,
  Key
>;

type BundleId = keyof typeof bundledNappletTitles;
export type NappletTarget = { id: BundleId; ref?: never } | { ref: string; id?: never };
export type NappletTab = {
  ref?: string;
  id?: string;
  title?: string;
  eventId?: string;
  address?: string;
  layoutTarget?: NappletTarget;
};

export const nappletAddress = (m: NappletManifest): string | undefined =>
  m.kind === 5129 ? undefined : `${m.kind}:${m.author}:${m.identifier}`;

export const bundledNappletId = (id: unknown): id is BundleId =>
  typeof id === 'string' && Object.hasOwn(bundledNappletTitles, id);

// Owner, 2026-12-12 (Post 235542): lava89 ships only Clock and Lava lamp. Timer and its alarms now live in Clock, so a
// saved Timer target opens Clock; Daily note and Tag board continue as ordinary napplets from their published addresses.
const TIMER_ADDRESS =
  '35129:a2c653944a1d07ebb161f690c1463f3605fbe29f354b7024a93d06d867c5bb84:timer';
const TIMER_REF =
  'naddr1qqzhg6tdv4eqyg9zcefegjsaql4mzc0kjrq5v0ekqha798e4fdczf2faqmvx03dmsspsgqqq3yusq82u68';
const formerlyBundled: Readonly<Record<string, string>> = {
  'daily-note':
    'naddr1qq9xgctfd3uj6mn0w3jsyg9zcefegjsaql4mzc0kjrq5v0ekqha798e4fdczf2faqmvx03dmsspsgqqq3yusrvywva',
  'tag-board':
    'naddr1qqyhgct8943x7ctjvspzpgkx2w2y58g8awckra5sc9rr7ds9l03f7d2twqj2j0gxmpnutwuyqvzqqqyf8yyt35yk',
};
/** The Timer napplet's address or canonical reference, which Clock now serves. */
export const retiredTimer = (address?: string, ref?: unknown): boolean =>
  address === TIMER_ADDRESS || (typeof ref === 'string' && ref.toLowerCase() === TIMER_REF);
const successor = (id: unknown, ref: unknown, address?: string): NappletTarget | undefined => {
  if (retiredTimer(address, ref)) return { id: 'clock' };
  const moved =
    typeof id === 'string' && Object.hasOwn(formerlyBundled, id) ? formerlyBundled[id] : undefined;
  return moved ? { ref: moved } : undefined;
};

// Only the public link shape is checked here. The Worker validates the reference and manifest.
const publicRef = /^(naddr|nevent)1[023456789acdefghjklmnpqrstuvwxyz]{6,4990}$/i;

export function nappletTabTarget(value: unknown): NappletTarget | undefined {
  if (!value || typeof value !== 'object') return;
  const { id, ref, address } = value as { id?: unknown; ref?: unknown; address?: unknown };
  const moved = successor(id, ref, typeof address === 'string' ? address : undefined);
  if (moved) return moved;
  if (bundledNappletId(id)) return { id };
  if (
    typeof ref === 'string' &&
    publicRef.test(ref) &&
    (ref === ref.toLowerCase() || ref === ref.toUpperCase())
  )
    return { ref };
}

export const savedNappletTabTarget = (state: Partial<NappletTab>): NappletTarget | undefined =>
  successor(undefined, undefined, state.address) ??
  nappletTabTarget(state.layoutTarget) ??
  nappletTabTarget(state);

/** Rewrites a saved tab that still names a retired napplet, before it is drawn. */
export function settleNappletTab(instance: string): void {
  const state = loadViewState<NappletTab>(instance);
  const target = savedNappletTabTarget(state);
  const saved = state.layoutTarget ?? state;
  if (!target || (target.id === saved.id && target.ref === saved.ref)) return;
  identityFamily(instance)?.set(instance, { ...target, layoutTarget: target });
  saveViewState(instance, {
    ...state,
    id: target.id,
    ref: target.ref,
    title: undefined,
    eventId: undefined,
    address: undefined,
    layoutTarget: target,
  });
}

const updated = new EventTarget(); // one listener per mounted napplet, released on unmount

export const refreshNappletTarget = (instance: string) =>
  updated.dispatchEvent(new Event(instance));

export function applyNappletTabTarget(
  instance: string,
  target?: NappletTarget,
  family: Family | undefined = identityFamily(instance),
): void {
  if (family) {
    const prior = savedNappletTabTarget(family.get(instance) ?? {});
    if (prior?.id === target?.id && prior?.ref === target?.ref) return;
    family.set(instance, target ? { ...target, layoutTarget: target } : undefined);
    if (mountedFamily() === family) updated.dispatchEvent(new Event(instance));
    return;
  }
  if (!target) return;
  const state = loadViewState<NappletTab>(instance);
  const current = savedNappletTabTarget(state);
  if (current?.id === target.id && current?.ref === target.ref) return;
  saveViewState(instance, {
    ...state,
    id: target.id,
    ref: target.ref,
    eventId: undefined,
    address: undefined,
    layoutTarget: target,
  });
  updated.dispatchEvent(new Event(instance));
}

export function watchNappletTabTarget(instance: string, fn: () => void): () => void {
  updated.addEventListener(instance, fn);
  const off = kv.onChanged((key) => {
    if (!identityFamily(instance) && key === `view:${instance}`) fn();
  });
  return () => {
    updated.removeEventListener(instance, fn);
    off();
  };
}
