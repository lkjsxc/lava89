// Include the full license/notice files from the target dependency graph.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
const meta = JSON.parse(execFileSync('cargo', ['metadata', '--locked', '--format-version=1', '--filter-platform=wasm32-unknown-unknown'], { maxBuffer: 64 * 1024 * 1024 }));
const packages = new Map(meta.packages.map(p => [p.id, p]));
const nodes = new Map(meta.resolve.nodes.map(n => [n.id, n]));
const root = meta.packages.find(p => p.name === 'lava89-engine-worker' && !p.source);
const used = new Set();
function visit(id) {
  if (used.has(id)) return;
  used.add(id);
  for (const dep of nodes.get(id).deps) if (dep.dep_kinds.some(k => k.kind !== 'dev')) visit(dep.pkg);
}
visit(root.id);
const parts = ['lava89lib third-party notices\n\nConservative build dependency inventory for the wasm32-unknown-unknown target.\nThe generated JavaScript is from wasm-bindgen; no third-party runtime JS is bundled separately.\n'];
for (const p of [...used].map(id => packages.get(id)).filter(p => p.source).sort((a,b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))) {
  const dir = dirname(p.manifest_path);
  const names = new Set(readdirSync(dir).filter(name => /^(license|licence|unlicense|copying|copyright|notice)([._-]|$)/i.test(name)));
  if (p.license_file) names.add(p.license_file);
  parts.push('\n' + '='.repeat(72) + '\n' + p.name + ' ' + p.version + ' (' + (p.license || p.license_file || 'unspecified') + ')\n' + (p.repository || p.source) + '\n');
  function include(name) {
    const path = join(dir, name);
    if (!existsSync(path)) return;
    if (statSync(path).isDirectory()) {
      for (const file of readdirSync(path).sort()) include(join(name, file));
    } else {
      parts.push('\n--- ' + name + ' ---\n' + readFileSync(path, 'utf8') + '\n');
    }
  }
  for (const name of [...names].sort()) include(name);
}
const rust = join(execFileSync('rustc', ['--print', 'sysroot'], { encoding: 'utf8' }).trim(), 'share/doc/rust');
parts.push('\n' + '='.repeat(72) + '\nRust standard library and compiler runtime notices\n');
for (const file of ['COPYRIGHT-library.html']) {
  if (existsSync(join(rust, file))) parts.push('\n--- ' + file + ' ---\n' + readFileSync(join(rust, file), 'utf8') + '\n');
}
if (existsSync(join(rust, 'licenses'))) {
  for (const file of readdirSync(join(rust, 'licenses')).sort()) {
    const path = join(rust, 'licenses', file);
    if (statSync(path).isFile()) parts.push('\n--- ' + file + ' ---\n' + readFileSync(path, 'utf8') + '\n');
  }
}
writeFileSync(process.argv[2], parts.join(''));
console.log('ok library-notices (' + used.size + ' dependency nodes)');
