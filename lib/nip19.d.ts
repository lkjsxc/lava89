export type Nip19 =
  | { type: 'npub'; pubkey: string }
  | { type: 'note'; id: string }
  | { type: 'nprofile'; pubkey: string; relays: string[] }
  | { type: 'nevent'; id: string; relays: string[]; author?: string; kind?: number }
  | { type: 'naddr'; identifier: string; pubkey: string; kind: number; relays: string[] };
/** Decode a public NIP-19 identifier, with or without `nostr:`. Throws a TypeError; always refuses nsec. */
export function decode(value: string): Nip19;
/** Hex public key from an npub, an nprofile or a hex key. Throws a TypeError for anything else. */
export function toPubkey(value: string): string;
export function encodeNpub(pubkey: string): string;
export function encodeNote(id: string): string;
