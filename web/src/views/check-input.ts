// What the Check field holds, read as text only: which kind it names when the words say so, and the query it makes.
// Decoding, validation and policy stay in the engine (docs/engine-proposals/2026-12-13-check.md); this only picks
// the explicit target the engine asks for, so a pasted code moves the kind tabs and an ambiguous one asks the reader.
import type { CheckQuery } from '../engine/protocol.ts';

export type CheckKind = 'name' | 'lightning' | 'post' | 'person';
export const CHECK_KINDS: readonly CheckKind[] = ['name', 'lightning', 'post', 'person'];

const SECRET = /^(?:nostr:)?(?:nsec1|ncryptsec1)/i;
const PERSON = /^(?:nostr:)?(?:npub1|nprofile1)/i;
const POST = /^(?:nostr:)?(?:note1|nevent1|naddr1)/i;
const HEX = /^[0-9a-fA-F]{64}$/;

export type CheckRead = {
  /** The kind the text itself names (a bech32 code, or an address while on Post or Person). */
  readonly kind?: CheckKind;
  /** A secret key: never sent, never kept. */
  readonly secret: boolean;
  /** 64 hex characters while on Name or Lightning: the reader must say post or key. */
  readonly hex: boolean;
};

export function readCheck(raw: string, current: CheckKind): CheckRead {
  const text = raw.trim();
  if (SECRET.test(text)) return { secret: true, hex: false };
  if (PERSON.test(text)) return { kind: 'person', secret: false, hex: false };
  if (POST.test(text)) return { kind: 'post', secret: false, hex: false };
  const named = current === 'name' || current === 'lightning';
  if (!named && text.includes('@')) return { kind: 'name', secret: false, hex: false };
  return { secret: false, hex: named && HEX.test(text) };
}

/** The server a name or address names: the part after the last @, or the whole of a bare NIP-05 domain. */
export function checkDomain(raw: string, kind: CheckKind): string {
  const text = raw.trim().toLowerCase();
  if (kind !== 'name' && kind !== 'lightning') return '';
  const at = text.lastIndexOf('@');
  if (at >= 0) return text.slice(at + 1);
  return kind === 'name' && text.includes('.') ? text : '';
}

/** What a name reads as in sentences: NIP-05's `_@domain` is the domain alone. */
export const checkSubject = (raw: string, kind: CheckKind): string => {
  const text = raw.trim();
  if (kind !== 'name' && kind !== 'lightning') return text;
  const lower = text.toLowerCase();
  return lower.startsWith('_@') ? lower.slice(2) : lower;
};

/** The query for the field, or undefined when nothing may be sent (empty, secret, or hex without a kind). */
export function checkQuery(raw: string, kind: CheckKind, ask: boolean): CheckQuery | undefined {
  const text = raw.trim();
  const read = readCheck(text, kind);
  if (!text || read.secret || read.hex) return undefined;
  const named = kind === 'name' || kind === 'lightning';
  const mode = named && ask ? 'resolve-https' : 'cache-only';
  if (kind === 'name') return { mode, target: { k: 'nip05', name: text.toLowerCase() } };
  if (kind === 'lightning')
    return { mode, target: { k: 'lightningAddress', address: text.toLowerCase() } };
  if (HEX.test(text))
    return {
      mode,
      target:
        kind === 'post'
          ? { k: 'eventId', id: text.toLowerCase() }
          : { k: 'pubkey', pubkey: text.toLowerCase() },
    };
  return { mode, target: { k: 'reference', value: text } };
}
