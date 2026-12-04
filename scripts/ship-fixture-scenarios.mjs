import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function scenarioSmoke(root, log) {
  const permanent = existsSync(join(root, 'smoke-fail.txt'));
  const flaky = existsSync(join(root, 'smoke-flake.txt'));
  const prior = process.env.LKJSTR_SMOKE_RETRY;
  const output = process.env.LKJSTR_SMOKE_OUTPUT;
  if (!permanent && !flaky) return;
  const scenarios = {
    workspace: { status: 'ok', ran: !prior, checks: ['workspace rendered'] },
    'nip07-late': {
      status: permanent || !prior ? 'failed' : 'ok',
      ran: true,
      checks: ['late injection'],
    },
  };
  if (prior) {
    assert.equal(dirname(prior), join(dirname(output), 'smoke-1'));
    assert.equal(JSON.parse(readFileSync(prior, 'utf8'))['nip07-late'].status, 'failed');
  }
  log({ command: 'scenarios', names: Object.keys(scenarios).filter(name => scenarios[name].ran) });
  const pause = process.env.LAVA89_SHIP_TEST_PAUSE_SMOKE;
  if (pause && !prior && output.includes('/full/')) {
    const until = performance.now() + 5000;
    while (!existsSync(pause) && performance.now() < until) await delay(20);
    assert.ok(existsSync(pause), 'fixture did not allow initial smoke to finish');
  }
  writeFileSync(join(output, 'smoke-real-scenarios.json'), JSON.stringify(scenarios));
  if (scenarios['nip07-late'].status === 'failed') process.exit(1);
}
