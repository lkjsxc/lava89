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
console.log('ok lava89lib packed exports, declarations, glue and memchr UNLICENSE');
