import assert from 'node:assert/strict';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runBiome } from './check-biome.ts';

test('Biome shows errors first and retains the full console output', () => {
  const cwd = process.cwd();
  const output = process.env.LKJSTR_SMOKE_OUTPUT;
  const root = mkdtempSync(join(tmpdir(), 'lava89-biome-'));
  try {
    mkdirSync(join(root, 'tests'));
    copyFileSync(new URL('../biome.json', import.meta.url), join(root, 'biome.json'));
    symlinkSync(new URL('../node_modules', import.meta.url), join(root, 'node_modules'), 'dir');
    const notices = Array.from(
      { length: 40 },
      (_, i) => `const _notice${i} = 'Fixture ' + input;\n`,
    ).join('');
    writeFileSync(join(root, 'tests', 'notices.ts'), `const input = Math.random();\n${notices}`);
    writeFileSync(join(root, 'tests', 'unformatted.ts'), 'const _error = 1\n');
    process.env.LKJSTR_SMOKE_OUTPUT = join(root, 'output');
    process.chdir(root);

    const failure = runBiome();
    assert.match(failure, /biome failed:\nFull output: .+\n[^\n]*unformatted\.ts/);
    assert.ok(failure.length < 6300);
    const full = readFileSync(/^Full output: (.+)$/m.exec(failure)[1], 'utf8');
    assert.ok(full.includes('unformatted.ts'));
    assert.equal(full.match(/lint\/style\/useTemplate/g)?.length, 40);
    assert.ok(full.length > failure.length);
  } finally {
    process.chdir(cwd);
    if (output === undefined) delete process.env.LKJSTR_SMOKE_OUTPUT;
    else process.env.LKJSTR_SMOKE_OUTPUT = output;
    rmSync(root, { recursive: true, force: true });
  }
});
