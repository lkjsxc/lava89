// Check the packed bytes in isolation, before installing the consumer or opening a browser.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const archive = process.argv[2];
assert(archive, 'Expected the path to a packed lava89lib tarball');
const member = name => execFileSync('tar', ['-xOzf', archive, 'package/' + name], {
  encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
});
const source = name => readFileSync(new URL('../lib/' + name, import.meta.url), 'utf8');
const manifest = JSON.parse(member('package.json'));
assert.deepEqual(manifest.exports, JSON.parse(source('package.json')).exports);
assert.equal(manifest.types, './index.d.ts');
assert.equal(member('index.d.ts'), source('index.d.ts'));

const glue = member('lava89_engine.js');
assert(glue.length && !glue.includes('@ts-self-types'), 'Unexpected glue @ts-self-types directive');

// Scope this to the crate. Rust's own HTML also includes Unlicense text for memchr.
const sections = member('THIRD_PARTY_NOTICES.txt').split('\n' + '='.repeat(72) + '\n');
const crates = sections.filter(section => section.startsWith('memchr '));
assert.equal(crates.length, 1, 'Expected one memchr notice section');
const files = crates[0].split('\n--- ').filter(file => file.startsWith('UNLICENSE ---\n'));
assert.equal(files.length, 1, 'Expected one memchr UNLICENSE');
const text = files[0].slice('UNLICENSE ---\n'.length).replace(/\n$/, '');
assert.equal(createHash('sha256').update(text).digest('hex'),
  '7e12e5df4bae12cb21581ba157ced20e1986a0508dd10d0e8a4ab9a4cf94e85c',
  'Expected the complete memchr 2.8.1 UNLICENSE');
for (const name of ['nip19.js', 'nip19.d.ts']) assert.equal(member(name), source(name));
await import('./check-library-nip19.mjs');
// Published NIP-19 vectors, then a mistyped character and a secret key.
const nip19 = await import(new URL('../lib/nip19.js', import.meta.url));
const hex = '3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d';
const npub = 'npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6';
assert.equal(nip19.encodeNpub(hex), npub);
assert.equal(nip19.toPubkey('nostr:' + npub), hex);
assert.deepEqual(nip19.decode('nprofile1qqsrhuxx8l9ex335q7he0f09aej04zpazpl0ne2cgukyawd24mayt8gpp4mhxue69uhhytnc9e3k7mgpz4mhxue69uhkg6nzv9ejuumpv34kytnrdaksjlyr9p'),
  { type: 'nprofile', pubkey: hex, relays: ['wss://r.x.com', 'wss://djbas.sadkb.com'] });
assert.throws(() => nip19.decode(npub.replace('80cv', '80cw')), /checksum/);
assert.throws(() => nip19.decode('nsec1' + 'q'.repeat(58)), /secret key/);
assert.throws(() => nip19.toPubkey(nip19.encodeNote(hex)), /not note/);
console.log('ok lava89lib packed exports, declarations, glue and memchr UNLICENSE');
