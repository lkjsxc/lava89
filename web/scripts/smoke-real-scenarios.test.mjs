import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCheckInventory } from './smoke-check-inventory.mjs';
import { createSmokeResults } from './smoke-real-results.mjs';
import { createScenarioRunner } from './smoke-real-scenarios.mjs';

test('the smoke retry reuses passing coverage and still requires all checks in the retried scenario', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'lava89-scenarios-'));
  const browser = { contexts: () => [] };
  const file = 'smoke-real-scenarios.json';
  const before = { output: process.env.LKJSTR_SMOKE_OUTPUT, retry: process.env.LKJSTR_SMOKE_RETRY };
  t.after(() => {
    if (before.output === undefined) delete process.env.LKJSTR_SMOKE_OUTPUT;
    else process.env.LKJSTR_SMOKE_OUTPUT = before.output;
    if (before.retry === undefined) delete process.env.LKJSTR_SMOKE_RETRY;
    else process.env.LKJSTR_SMOKE_RETRY = before.retry;
    rmSync(directory, { recursive: true, force: true });
  });
  const open = (name) => {
    process.env.LKJSTR_SMOKE_OUTPUT = join(directory, name);
    const inventory = createCheckInventory(['sign in', 'post', 'next scenario', 'no page errors']);
    const results = createSmokeResults(inventory);
    return {
      check: results.check,
      ...createScenarioRunner({ browser, inventory, results, errors: [] }),
    };
  };
  delete process.env.LKJSTR_SMOKE_RETRY;
  const initial = open('initial');
  await initial.run('signer', () => initial.check('sign in', false));
  await initial.run('later', () => initial.check('next scenario'));
  initial.complete();
  process.env.LKJSTR_SMOKE_RETRY = join(directory, 'initial', file);

  const omitted = open('omitted');
  await omitted.run('signer', () => omitted.check('sign in'));
  await omitted.run('later', () => assert.fail('the passing scenario ran again'));
  assert.throws(() => omitted.complete(), /"missing":\["post"\]/);

  const retry = open('retry');
  await retry.run('signer', () => {
    retry.check('sign in');
    retry.check('post');
  });
  await retry.run('later', () => assert.fail('the passing scenario ran again'));
  retry.complete();
  assert.deepEqual(JSON.parse(readFileSync(join(directory, 'retry', file), 'utf8')), {
    signer: { status: 'ok', ran: true, checks: ['sign in', 'post'] },
    later: { status: 'ok', ran: false, checks: ['next scenario'] },
  });
});
