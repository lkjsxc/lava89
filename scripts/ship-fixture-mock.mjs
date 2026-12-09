import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function mockSmoke(args, root, log, build) {
  if (args[0] === 'build') {
    // Retain the actual base build's marker, rather than inspecting the restored head.
    build();
    if (existsSync(join(root, 'mock-smoke-base-fail.txt')))
      writeFileSync(join(root, 'dist/base-red.txt'), 'red');
  }
  if (args[0] === 'smoke:mock' || args[0] === 'smoke:mock:steps') {
    const replay = args[0] === 'smoke:mock:steps';
    const red = replay
      ? existsSync(join(process.env.LKJSTR_MOCK_DIST, 'base-red.txt'))
      : existsSync(join(root, 'mock-smoke-base-fail.txt')) ||
        existsSync(join(root, 'mock-smoke-fail.txt')) ||
        ['mock-smoke-first.txt', 'mock-smoke-second.txt'].every(file => existsSync(join(root, file)));
    const otherRed = !replay && existsSync(join(root, 'mock-smoke-other-fail.txt'));
    const name = 'Docs fold state survives reload';
    const other = 'another fact fails';
    const step = (facts, exception = null) => ({ facts, errors: [], exception });
    const steps = {
      desktop: step([[name, !red], [other, !otherRed]]),
      unaffected: step([['unaffected passes', true]]),
    };
    if (replay) {
      const plan = JSON.parse(readFileSync(process.env.LKJSTR_MOCK_STEPS, 'utf8'));
      const selected = Object.keys(plan.steps).filter(key => plan.steps[key].facts.some(([, ok]) => !ok));
      assert.deepEqual(selected, ['desktop']);
      assert.ok(existsSync(join(process.env.LKJSTR_MOCK_DIST, 'index.html')));
      delete steps.unaffected;
      log({ command: 'mock-base-steps', selected, dist: process.env.LKJSTR_MOCK_DIST });
      if (process.env.LAVA89_SHIP_TEST_MOCK_BASE_INCOMPLETE)
        steps.desktop = step([], 'threw at other.ts:1:1: setup failed');
    }
    const rows = Object.values(steps);
    const checks = rows.reduce((total, row) => total + row.facts.length, 0);
    const failures = rows.reduce((total, row) => total + row.facts.filter(([, ok]) => !ok).length + Number(!!row.exception), 0);
    const firstFailure = rows.flatMap(row => [...row.facts.filter(([, ok]) => !ok).map(([name]) => name), ...(row.exception ? [row.exception] : [])])[0];
    if (existsSync(join(root, 'mock-smoke-no-report.txt'))) process.exit(0);
    writeFileSync(join(process.env.LKJSTR_SMOKE_OUTPUT, 'smoke-mock-report.json'), JSON.stringify({ checks, failures, firstFailure, steps }));
    console.log(firstFailure ?? 'ok smoke');
    if (failures) process.exit(1);
  }
}
