import type { AppletEvent, NappletManifest, NappletReactionTarget } from '../engine/protocol.ts';
import type { Choice } from '../wm/launcher.ts';
import { reactionBundle } from './napplet-catalog.ts';

export function manifestTarget(m: NappletManifest, proof?: AppletEvent): NappletReactionTarget {
  return {
    id: m.id,
    kind: m.kind,
    author: m.author,
    ...(m.kind !== 5129 ? { address: `${m.kind}:${m.author}:${m.identifier}` } : {}),
    ...(proof ? { proof } : {}),
  };
}

export const reactionKey = (target: NappletReactionTarget): string => target.address ?? target.id;
export const MAX_OWN_REACTIONS = 100;

export function ownReactionFilters(account: string, targets: readonly NappletReactionTarget[]) {
  const addresses = [
    ...new Set(targets.flatMap((target) => (target.address ? [target.address] : []))),
  ];
  const ids = [...new Set(targets.map((target) => target.id))];
  const base = { kinds: [7], authors: [account], limit: MAX_OWN_REACTIONS };
  return [
    ...(addresses.length ? [{ ...base, '#a': addresses }] : []),
    ...(ids.length ? [{ ...base, '#e': ids }] : []),
  ];
}

/** The built-in catalog carries signed events from the release, not arbitrary relay input.
 * The engine verifies the complete proof before signing the reaction. */
export function choiceTarget(choice: Choice): NappletReactionTarget | undefined {
  const proof = reactionBundle(choice);
  if (choice.manifest)
    return manifestTarget(choice.manifest, proof?.id === choice.manifest.id ? proof : undefined);
  if (!proof || (proof.kind !== 35129 && proof.kind !== 15129 && proof.kind !== 5129)) return;
  const d = proof.tags.find(([key]) => key === 'd')?.[1] ?? '';
  return {
    id: proof.id,
    kind: proof.kind,
    author: proof.pubkey,
    ...(proof.kind !== 5129 ? { address: `${proof.kind}:${proof.pubkey}:${d}` } : {}),
    proof,
  };
}
