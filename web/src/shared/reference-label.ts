import type { ReferenceKind, ReferenceSegment } from '../engine/protocol.ts';
import { t } from './i18n.ts';

/** Kinds whose card says what it is: a press opens something other than a post. A note, an article or an unknown
 * item is its words, title and author alone. */
export type SaidKind = Exclude<ReferenceKind, 'note' | 'profile' | 'article' | 'item'>;
export const saysKind = (kind: ReferenceKind): kind is SaidKind =>
  kind !== 'note' && kind !== 'profile' && kind !== 'article' && kind !== 'item';
export const referenceKind = (kind: SaidKind): string => t(`ref.${kind}`);

/** The reference itself, shortened: `note1abcdefgh…wxyz`. */
export const shortId = (bech32: string): string =>
  bech32.length > 18 ? `${bech32.slice(0, 12)}…${bech32.slice(-4)}` : bech32;

/** What a reference says before its target is known: whose it is ("Mina: …"), else its own short id. Never a kind
 * word with a name ("Note · Mina"; owner, 2026-12-03 04:59 JST). A titled address arrives as its title. */
export function referenceText(segment: ReferenceSegment): string {
  const { fallback, bech32, text } = segment;
  if (segment.written) return text;
  if (fallback) return fallback.author ? `${fallback.author}: …` : shortId(bech32);
  // A draft's own words (an npub it names) stay as written; a bare post id reads shortened.
  if (!/^(?:note|nevent|naddr)1/i.test(bech32)) return text;
  return text && text !== bech32 && text !== `nostr:${bech32}` ? text : shortId(bech32);
}
