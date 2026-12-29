// NIP-19 identifiers for pages. Pure and synchronous: no Worker, no Wasm, no secret keys.
const ALPHABET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const HEX = /^[0-9a-f]{64}$/;
function checksum(values) {
  let sum = 1;
  for (const value of values) {
    const top = sum >>> 25;
    sum = (sum & 0x1ffffff) << 5 ^ value;
    [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((g, i) => { if (top >>> i & 1) sum ^= g; });
  }
  return sum;
}
const expand = prefix => [...prefix].map(c => c.charCodeAt(0) >> 5).concat(0, [...prefix].map(c => c.charCodeAt(0) & 31));
function regroup(values, from, to, pad) {
  let held = 0, bits = 0;
  const out = [];
  for (const value of values) {
    held = (held << from | value) & 0xfff;
    bits += from;
    while (bits >= to) { bits -= to; out.push(held >> bits & (1 << to) - 1); }
  }
  if (pad) { if (bits) out.push(held << to - bits & (1 << to) - 1); }
  else if (bits >= from || held & (1 << bits) - 1) throw new TypeError('Invalid NIP-19 padding');
  return out;
}
const BYTE_HEX = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, '0'));
function toHex(bytes) {
  const pairs = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) pairs[i] = BYTE_HEX[bytes[i]];
  return pairs.join('');
}
function key(bytes) {
  if (bytes?.length !== 32) throw new TypeError('Invalid NIP-19 length');
  return toHex(bytes);
}
function encode(prefix, hex) {
  if (typeof hex !== 'string' || !HEX.test(hex)) throw new TypeError('Expected 64 lowercase hex characters');
  const words = regroup(hex.match(/../g).map(b => parseInt(b, 16)), 8, 5, true);
  const sum = checksum([...expand(prefix), ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  for (let i = 5; i >= 0; i--) words.push(sum >>> 5 * i & 31);
  return prefix + '1' + words.map(w => ALPHABET[w]).join('');
}
export const encodeNpub = pubkey => encode('npub', pubkey);
export const encodeNote = id => encode('note', id);
export function decode(value) {
  if (typeof value !== 'string') throw new TypeError('Expected a NIP-19 string');
  let text = value.trim().replace(/^nostr:/i, '');
  if (text.length > 5000 || text !== text.toLowerCase() && text !== text.toUpperCase()) throw new TypeError('Not a NIP-19 identifier');
  text = text.toLowerCase();
  const split = text.lastIndexOf('1'), type = text.slice(0, split);
  if (type === 'nsec') throw new TypeError('This is a secret key. lava89lib never handles secret keys');
  if (!['npub', 'note', 'nprofile', 'nevent', 'naddr'].includes(type)) throw new TypeError('Not a NIP-19 identifier');
  const words = [...text.slice(split + 1)].map(c => ALPHABET.indexOf(c));
  if (words.length < 6 || words.includes(-1) || checksum([...expand(type), ...words]) !== 1) {
    throw new TypeError(`Invalid ${type}: the checksum does not match, so a character is missing or mistyped`);
  }
  const bytes = regroup(words.slice(0, -6), 5, 8, false);
  if (type === 'npub') return { type, pubkey: key(bytes) };
  if (type === 'note') return { type, id: key(bytes) };
  const fields = [[], [], [], []];
  for (let i = 0; i < bytes.length;) {
    const [tag, size] = [bytes[i], bytes[i + 1]], end = i + 2 + size;
    if (size === undefined || end > bytes.length) throw new TypeError(`Invalid ${type}: truncated data`);
    fields[tag]?.push(Uint8Array.from(bytes.slice(i + 2, end)));
    i = end;
  }
  const [special, relayBytes, authors, kinds] = fields;
  const string = b => new TextDecoder().decode(b);
  const relays = relayBytes.map(string);
  const kind = kinds[0]?.length === 4 ? new DataView(kinds[0].buffer).getUint32(0) : undefined;
  if (type === 'nprofile') return { type, pubkey: key(special[0]), relays };
  if (type === 'nevent') {
    return { type, id: key(special[0]), relays, ...authors.length && { author: key(authors[0]) }, ...kind !== undefined && { kind } };
  }
  if (!special.length || kind === undefined) throw new TypeError('Invalid naddr: missing identifier or kind');
  return { type, identifier: string(special[0]), pubkey: key(authors[0]), kind, relays };
}
export function toPubkey(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (HEX.test(text)) return text;
  const found = decode(text);
  if (!('pubkey' in found) || found.type === 'naddr') throw new TypeError(`Expected npub, nprofile or hex public key, not ${found.type}`);
  return found.pubkey;
}
