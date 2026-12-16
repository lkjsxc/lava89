import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import workspace from './package.json' with { type: 'json' };

const [pack] = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts'], {
  cwd: 'dist', encoding: 'utf8',
}));
assert.equal(pack.name, workspace.name);
assert.equal(pack.version, workspace.version);
const archive = resolve('dist', pack.filename);
const cwd = mkdtempSync(join(tmpdir(), 'tiles-consumer-'));
const run = (cmd, args) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
try {
  writeFileSync(join(cwd, 'package.json'), '{"private":true,"type":"module"}\n');
  copyFileSync('consumer.mts', join(cwd, 'consumer.mts'));
  run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', archive]);
  const installed = join(cwd, 'node_modules', workspace.name);
  for (const file of ['LICENSE', 'NOTICE']) {
    assert.deepEqual(readFileSync(join(installed, file)), readFileSync(file));
  }
  const pkg = JSON.parse(readFileSync(join(installed, 'package.json')));
  assert.equal(pkg.private, undefined);
  assert.equal(pkg.scripts, undefined);
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.license, 'Apache-2.0');
  run('tsc', ['--strict', '--module', 'NodeNext', '--target', 'ES2023', 'consumer.mts']);
  run(process.execPath, ['consumer.mjs']);
  console.log(`ok packed ${pack.id} ESM, declarations, LICENSE and NOTICE (${pack.integrity})`);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
