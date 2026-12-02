import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fixture } from './ship-test-support.mjs';

test('hand-in refuses a real Vitest failure by name and admits the fixed branch', t => {
  const f = fixture(t, { vitest: true });
  const path = 'web/tests/admission.test.mjs';
  const commitTest = expected => {
    writeFileSync(join(f.root, path), `
import { expect, test } from 'vitest';
test('first named assertion', () => expect(1).toBe(${expected}));
test('another named assertion', () => expect(1).toBe(${expected}));
`);
    f.git(['add', path]);
    f.git(['commit', '-m', 'Admission Vitest fixture']);
  };
  const handIn = () => f.train(['--hand-in', '--', 'true']);
  const refs = () => f.git(['for-each-ref', '--format=%(objectname)', 'refs/lkjstr/train/']);
  commitTest(2);
  const red = handIn();
  assert.equal(red.status, 1, red.stdout + red.stderr);
  assert.equal(red.stderr.split('\n')[0],
    'Hand-in refused: web unit tests (Vitest) failed (exit 1): first named assertion.');
  assert.equal(existsSync(join(f.root, '.git/lkjstr-train')), false);
  assert.equal(refs(), '');
  commitTest(1);
  const green = handIn();
  assert.equal(green.status, 0, green.stdout + green.stderr);
  assert.match(green.stdout, /^Handed in /m);
  assert.equal(refs(), f.git(['rev-parse', 'HEAD']));
});
