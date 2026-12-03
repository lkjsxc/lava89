#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=4
cargo test --locked --manifest-path crates/lava89-host/Cargo.toml --test site
pnpm --dir web build

node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (path) => readFileSync(path);
const json = (path) => JSON.parse(read(path));
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function pngSize(data, name) {
  assert.deepEqual(data.subarray(0, 8), pngSignature, name);
  assert.equal(data.toString('ascii', 12, 16), 'IHDR', name);
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
}
function ico(data, name) {
  assert.equal(data.readUInt32LE(0), 0x00010000, name);
  const sizes = [];
  for (let i = 0; i < data.readUInt16LE(4); i++) {
    const entry = 6 + 16 * i;
    const offset = data.readUInt32LE(entry + 12);
    const end = offset + data.readUInt32LE(entry + 8);
    assert(end <= data.length, name);
    const size = pngSize(data.subarray(offset, end), name);
    assert.deepEqual(size, [data[entry] || 256, data[entry + 1] || 256], name);
    sizes.push(size[0]);
  }
  return sizes.sort((a, b) => a - b);
}
function icns(data, name) {
  assert.equal(data.toString('ascii', 0, 4), 'icns', name);
  assert.equal(data.readUInt32BE(4), data.length, name);
  const dimensions = new Map([
    ['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128],
    ['ic08', 256], ['ic09', 512], ['ic10', 1024], ['ic11', 32],
    ['ic12', 64], ['ic13', 256], ['ic14', 512],
  ]);
  const sizes = new Set();
  for (let start = 8; start < data.length;) {
    const type = data.toString('ascii', start, start + 4);
    const end = start + data.readUInt32BE(start + 4);
    assert(end >= start + 8 && end <= data.length, name);
    const size = dimensions.get(type);
    if (size) {
      assert.deepEqual(pngSize(data.subarray(start + 8, end), name), [size, size], name);
      sizes.add(size);
    }
    start = end;
  }
  return [...sizes].sort((a, b) => a - b);
}

const manifestPath = 'manifest.webmanifest';
assert.deepEqual(read(join('dist', manifestPath)), read(join('static', manifestPath)));
const manifest = json(join('dist', manifestPath));
for (const { src, sizes } of [...manifest.icons, ...manifest.screenshots]) {
  assert.deepEqual(pngSize(read(join('dist', src)), src), sizes.split('x').map(Number), src);
  assert.deepEqual(read(join('dist', src)), read(join('static', src)), src);
}
for (const path of ['icon.svg', 'icon-dark.svg', 'apple-touch-icon.png', 'favicon.ico']) {
  assert.deepEqual(read(join('dist', path)), read(join('static', path)), path);
}
const source = read('dist/icon.svg');
assert.deepEqual(source, read('dist/icon-dark.svg'));
assert.match(source.toString('utf8'), /viewBox="0 0 1024 1024"/);
assert.doesNotMatch(source.toString('utf8'), /<image\b/);
const masked = read('static/icon-maskable.svg');
assert.deepEqual(masked, read('static/icon-touch.svg'));
function svgPaths(svg) {
  const pathData = svg.toString('utf8').matchAll(/<path\b[^>]*\bd="([^"]+)"/g);
  return Array.from(pathData, ([, data]) => data);
}
assert.deepEqual(svgPaths(masked), svgPaths(source));
assert.deepEqual(pngSize(read('dist/apple-touch-icon.png'), 'Apple touch icon'), [180, 180]);
const icoSizes = [16, 32, 48, 64, 128, 256];
assert.deepEqual(ico(read('dist/favicon.ico'), 'favicon'), icoSizes);
assert.deepEqual(read('dist/favicon.ico'), read('desktop/icons/icon.ico'));

const desktop = {
  'icons/icon.png': (data, name) => {
    assert.deepEqual(pngSize(data, name), [512, 512], name);
    assert.deepEqual([...data.subarray(24, 26)], [8, 6], `${name} must be RGBA8 for Tauri`);
  },
  'icons/icon.ico': (data, name) => assert.deepEqual(ico(data, name), icoSizes, name),
  'icons/icon.icns': (data, name) =>
    assert.deepEqual(icns(data, name), [32, 64, 128, 256, 512, 1024], name),
};
const bundle = json('desktop/tauri.conf.json').bundle;
assert.deepEqual([...bundle.icon].sort(), Object.keys(desktop).sort());
for (const path of bundle.icon) desktop[path](read(join('desktop', path)), path);
const android = 'desktop/gen/android/app/src/main/res';
for (const [density, scale] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  for (const [variant, size] of Object.entries({ '': 48, _round: 48, _foreground: 108 })) {
    const path = join(android, `mipmap-${density}/ic_launcher${variant}.png`);
    assert.deepEqual(pngSize(read(path), path), [size * scale, size * scale], path);
  }
}
console.log('ok lamp icon sizes');
JS
