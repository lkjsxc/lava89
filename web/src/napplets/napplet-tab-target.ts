import type { NappletManifest } from '../engine/protocol.ts';
import type { Key } from '../shared/i18n.ts';
import { kv } from '../shared/storage.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';

export const bundledNappletTitles = {
  clock: 'napplet.clock',
  'tag-board': 'napplet.tagBoard',
  'daily-note': 'napplet.dailyNote',
} as const satisfies Record<string, Key>;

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

// Only the public link shape is checked here. The Worker validates the reference and manifest.
const publicRef = /^(naddr|nevent)1[023456789acdefghjklmnpqrstuvwxyz]{6,4990}$/i;

export function nappletTabTarget(value: unknown): NappletTarget | undefined {
  if (!value || typeof value !== 'object') return;
  const { id, ref } = value as { id?: unknown; ref?: unknown };
  if (bundledNappletId(id)) return { id };
  if (
    typeof ref === 'string' &&
    publicRef.test(ref) &&
    (ref === ref.toLowerCase() || ref === ref.toUpperCase())
  )
    return { ref };
}

export const savedNappletTabTarget = (state: Partial<NappletTab>): NappletTarget | undefined =>
  nappletTabTarget(state.layoutTarget) ?? nappletTabTarget(state);

const updated = new EventTarget(); // one listener per mounted napplet, released on unmount

export function applyNappletTabTarget(instance: string, target: NappletTarget): void {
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
    if (key === `view:${instance}`) fn();
  });
  return () => {
    updated.removeEventListener(instance, fn);
    off();
  };
}
