import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));
const audio = 'reader: inline audio seek and device preferences survive reload';
const timeout = 'page.goto: Timeout 2000ms exceeded.';

// Exercise the real report writer and selection code, not the train's pnpm stub.
const code = `
import { createMockResults } from './web/scripts/smoke-mock-results.ts';
const { step, fact, finish } = createMockResults();
await step('reader', async () => {
  fact('audio setup', true);
  fact(${JSON.stringify(audio)}, process.env.VARIANT === 'pass');
});
await step('desktop', async () => {
  if (process.env.VARIANT !== 'pass')
    throw new Error(process.env.VARIANT === 'other' ? 'different exception' : ${JSON.stringify(timeout)});
  fact('desktop reached the end', true);
});
await step('unaffected', async () => fact('unaffected', true));
finish();
`;

function run(t, variant, selected) {
  const output = mkdtempSync(join(root, 'tmp/mock-receipt-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: root, encoding: 'utf8',
    env: { ...process.env, VARIANT: variant, LKJSTR_SMOKE_OUTPUT: output, LKJSTR_MOCK_STEPS: selected ?? '' },
  });
  assert.equal(result.status, variant === 'pass' ? 0 : 1, result.stdout + result.stderr);
  writeFileSync(join(output, 'status'), String(result.status));
  return { output, report: join(output, 'smoke-mock-report.json') };
}

test('the real mock reporter selects only failed steps, including exceptions, and matches exact names', t => {
  mkdirSync(join(root, 'tmp'), { recursive: true });
  const head = run(t, 'red');
  const receipt = JSON.parse(readFileSync(head.report));
  assert.deepEqual(Object.keys(receipt.steps), ['reader', 'desktop', 'unaffected']);
  assert.equal(receipt.failures, 2);
  assert.match(receipt.steps.desktop.exception, /page\.goto: Timeout 2000ms exceeded/);
  for (const [variant, verdicts] of [
    ['red', ['base failure', 'base failure']],
    ['pass', ['regression', 'regression']],
    ['other', ['base failure', 'unresolved']],
  ]) {
    const base = run(t, variant, head.report);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(base.report)).steps), ['reader', 'desktop']);
    const verdict = join(base.output, 'verdict.json');
    const result = spawnSync('python3', ['-I', join(root, 'scripts/ship-mock-compare.py'),
      head.output, base.output, 'candidate', 'base', verdict], { encoding: 'utf8' });
    assert.equal(result.status, variant === 'other' ? 1 : 0, result.stdout + result.stderr);
    const rows = JSON.parse(readFileSync(verdict)).failures;
    assert.deepEqual(rows.map(row => row.verdict), verdicts);
    assert.equal(rows[0].name, audio);
    assert.equal(rows[1].name, receipt.steps.desktop.exception);
    assert.ok(rows.every(row => row.head === head.report && row.base === base.report));
    if (variant === 'pass') assert.match(result.stdout, /reader: reader: inline audio seek/);
  }
});
