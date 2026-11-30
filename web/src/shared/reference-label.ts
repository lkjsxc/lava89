import type { ReferenceKind, ReferenceSegment } from '../engine/protocol.ts';
import { t } from './i18n.ts';

export const referenceKind = (kind: ReferenceKind): string => t(`ref.${kind}`);

export function referenceText(segment: ReferenceSegment): string {
  const { fallback } = segment;
  if (!fallback) {
    const { bech32, text } = segment;
    // A saved row from before readable labels may still carry the old display string.
    if (!/^(?:note|nevent|naddr)1/i.test(bech32)) return text;
    const shortened = `${bech32.slice(0, 12)}…${bech32.slice(-4)}`;
    if (text !== bech32 && text !== `nostr:${bech32}` && text !== shortened) return text;
    return referenceKind(/^(?:note1|nevent1)/i.test(bech32) ? 'note' : 'item');
  }
  const kind = referenceKind(fallback.kind);
  return fallback.author ? `${kind} · ${fallback.author}` : kind;
}
