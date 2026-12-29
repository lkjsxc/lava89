// Exercise public ID formatting without building the Worker or loading Wasm.
import assert from 'node:assert/strict';
import { decode, encodeNote, encodeNpub } from '../lib/nip19.js';

const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
const valid = [];
for (let start = 0; start < bytes.length; start += 32) {
  const hex = bytes.subarray(start, start + 32).toString('hex');
  valid.push([encodeNpub(hex), { type: 'npub', pubkey: hex }], [encodeNote(hex), { type: 'note', id: hex }]);
}

// TLV fields use typed arrays. The event and author use different byte ranges.
const low = bytes.subarray(0, 32).toString('hex');
const high = bytes.subarray(224).toString('hex');
valid.push(
  ['nprofile1qqsqqqgzqvzq2ps8pqys5zcvp58q7yq3zgf3g9gkzuvpjxsmrsw3u8cwva3xj',
    { type: 'nprofile', pubkey: low, relays: [] }],
  ['nevent1qqsqqqgzqvzq2ps8pqys5zcvp58q7yq3zgf3g9gkzuvpjxsmrsw3u8czyrswrchrunj7delga84whm8damhlpu0j7060tahhlrul47lulhl07qcyqqqqqqgr258du',
    { type: 'nevent', id: low, author: high, kind: 1, relays: [] }],
  ['naddr1qqqhsq3qqqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8qarc0sxpqqqp6nwslg6ch',
    { type: 'naddr', identifier: 'x', pubkey: low, kind: 30007, relays: [] }],
);

// Valid checksums, but 31 and 33 bytes respectively.
const invalid = [
  'npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqkxnxjx',
  'note1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq3djvtd',
];
for (const [value, expected] of valid) assert.deepEqual(decode(value), expected);
for (const value of invalid) {
  assert.throws(() => decode(value), { name: 'TypeError', message: 'Invalid NIP-19 length' });
}
const checked = valid.length + invalid.length;
assert.equal(checked, 21);
console.log(`ok lava89lib NIP-19 all 256 bytes, five types and length checks (${checked}/21 complete)`);
