import assert from 'node:assert/strict';
import test from 'node:test';
import { sessionPlan } from './session-plan.mjs';

test('development and full schedules use repeatable user actions and fixed checkpoints', () => {
  const development = sessionPlan('development');
  const full = sessionPlan('full');
  assert.deepEqual(development, sessionPlan('development'));
  assert.notDeepEqual(development.steps, sessionPlan('development', 7).steps);
  assert.deepEqual(development.checkpointsMs, [300000]);
  assert.deepEqual(full.checkpointsMs, [1800000, 3600000]);
  for (const plan of [development, full]) {
    for (const action of ['interrupt-relay', 'two-tabs', 'return-to-tab', 'publish'])
      assert.equal(plan.steps.filter((step) => step.action === action).length, 1);
    assert(plan.steps.every(({ atMs }, i) => atMs < plan.durationMs && (!i || atMs > plan.steps[i - 1].atMs)));
  }
});
