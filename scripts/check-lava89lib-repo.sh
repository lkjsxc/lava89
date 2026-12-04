#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const pkg = JSON.parse(readFileSync('lib/package.json', 'utf8'));
const home = 'https://github.com/lkjsxc/lava89lib';
assert.equal(pkg.repository.type, 'git');
assert.equal(pkg.repository.url, 'git+' + home + '.git');
// The package's public repository is a root-level project home. Its
// implementation is in an upstream gitlink, not a tracked lib/ directory.
assert.equal(pkg.repository.directory, undefined);
assert.equal(pkg.homepage, home + '#readme');
assert.equal(pkg.bugs.url, home + '/issues');
assert.ok(readFileSync('lib/README.md', 'utf8').includes(home));
console.log('ok lava89lib repository metadata');
JS
