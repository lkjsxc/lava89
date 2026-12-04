import assert from 'node:assert/strict';
import test from 'node:test';
import { validEvent } from '../nostr/event.mjs';
import { browsingFixture } from './session-fixture.mjs';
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

test('session arms use the same ordered signed arrivals and keep fixture posts in the past', () => {
  const plan = sessionPlan('development');
  const stamp = 1796385500;
  const fixture = browsingFixture(plan, stamp);
  assert.deepEqual(browsingFixture(plan, stamp), fixture);
  assert(plan.steps.every((step) => !step.events));
  const arrivals = fixture.steps.flatMap((step) => step.events?.toReversed() ?? []);
  assert(arrivals.every(validEvent));
  assert(arrivals.every((event, i) => event.created_at <= stamp &&
    event.created_at > (arrivals[i - 1] ?? fixture.initial[0]).created_at));
  assert.equal(fixture.steps.filter((step) => step.sustained).length, 10);
});
