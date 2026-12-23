// `note1…` for an event id the interface has only in hex (a reaction or repost's own id: ActRef carries no bech32).
// NIP-19 bech32 of the 32 bytes; nothing is parsed or looked up.
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values: readonly number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i] ?? 0;
  }
  return chk;
}

/** `note1…` for a 64-character hex id (`hrp` names another 32-byte NIP-19 kind), or undefined for anything else. */
export function noteRef(hex: string, hrp = 'note'): string | undefined {
  if (!/^[0-9a-f]{64}$/.test(hex)) return undefined;
  const words: number[] = [];
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < 64; i += 2) {
    acc = ((acc << 8) | Number.parseInt(hex.slice(i, i + 2), 16)) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((acc >>> bits) & 31);
    }
  }
  if (bits) words.push((acc << (5 - bits)) & 31);
  const expanded = [...hrp].map((c) => c.charCodeAt(0) >> 5);
  expanded.push(0, ...[...hrp].map((c) => c.charCodeAt(0) & 31));
  const mod = polymod([...expanded, ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const sum = Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...words, ...sum].map((w) => CHARSET[w]).join('')}`;
}

/** The event id a `note1…` or `nevent1…` from the engine names, to tell whether its post is already on screen. */
export function refId(bech32: string): string | undefined {
  const [, hrp, data = ''] = /^(note|nevent)1([a-z0-9]+)$/.exec(bech32) ?? [];
  if (!hrp) return undefined;
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const c of data.slice(0, -6)) {
    acc = ((acc << 5) | CHARSET.indexOf(c)) & 0xfff;
    bits += 5;
    if (bits >= 8) bytes.push((acc >>> (bits -= 8)) & 255);
  }
  const hex = (from: number): string | undefined =>
    bytes.length < from + 32
      ? undefined
      : bytes
          .slice(from, from + 32)
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
  if (hrp === 'note') return hex(0);
  // NIP-19 fields: a type, a length, a value. Type 0 is the id.
  for (let i = 0; i + 1 < bytes.length; i += 2 + (bytes[i + 1] ?? 0))
    if (bytes[i] === 0 && bytes[i + 1] === 32) return hex(i + 2);
  return undefined;
}
