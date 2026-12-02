import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

export function webAdmission(args, cwd, root, installFailure) {
  const vitestModules = process.env.LAVA89_SHIP_TEST_VITEST_MODULES;
  const modules = join(cwd, 'node_modules');
  if (args[0] === 'install' && basename(cwd) === 'web') {
    if (installFailure && (installFailure === 'all' || existsSync(join(dirname(root), installFailure)))) process.exit(1);
    if (vitestModules && !existsSync(modules)) symlinkSync(vitestModules, modules);
  }
  if (args[0] !== 'exec' || args[1] !== 'vitest') return;
  assert.equal(cwd, join(root, 'web'));
  if (vitestModules) {
    const result = spawnSync(process.execPath, [join(modules, 'vitest/vitest.mjs'), ...args.slice(2)], {
      stdio: 'inherit',
    });
    process.exit(result.status ?? 1);
  }
  if (existsSync(join(root, 'admission-trigger.txt')) && existsSync(join(root, 'vitest-overlap.txt'))) {
    const option = '--outputFile.json=';
    const report = args.find(arg => arg.startsWith(option)).slice(option.length);
    const fullName = 'admission fixture detects combined changes';
    const assertionResults = [{ status: 'failed', fullName }];
    writeFileSync(report, JSON.stringify({ testResults: [{ assertionResults }] }));
    console.error(`FAIL ${fullName}`);
    process.exit(1);
  }
}
