#!/bin/sh
# Check visible branding rather than byte-scanning compatibility identifiers in JS or WASM.
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm --dir web build
node --input-type=module <<'JS'
import {readdirSync, readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
for (const name of readdirSync('dist', {recursive: true})) {
  if (!/\.(html|webmanifest|txt|xml)$/.test(name)) continue;
  const body = readFileSync('dist/' + name, 'utf8').replaceAll('https://lkjstr.lkjsxc.com', '');
  assert(!/lkjstr/i.test(body), name + ': old public name');
}
const tauri = JSON.parse(readFileSync('desktop/tauri.conf.json', 'utf8'));
assert.equal(tauri.productName, 'lava89');
assert.equal(tauri.identifier, 'com.lkjsxc.lkjstr');
const manifest = JSON.parse(readFileSync('dist/manifest.webmanifest', 'utf8'));
assert.equal(manifest.name, 'lava89');
assert.equal(manifest.short_name, 'lava89');
JS
pnpm --dir web exec vitest run tests/vault-ui-backup.test.ts
echo "ok rename A public branding"
