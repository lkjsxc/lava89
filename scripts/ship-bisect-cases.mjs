import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { deploys, handIn, mail, smokes, trainFixture as base } from './ship-test-support.mjs';

test('the train retries only the failed scenario on the same archive and reports a flake', t => {
  const f = base(t);
  const revision = handIn(f, 'flaky', 'smoke-flake.txt', 'alice');
  const run = f.train(['--automatic']);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.deepEqual(smokes(f).map(row => row.build), ['build 1\n', 'build 1\n']);
  assert.deepEqual(f.events().filter(row => row.command === 'scenarios').map(row => row.names),
    [['workspace', 'nip07-late'], ['nip07-late']]);
  assert.equal(deploys(f.events()).length, 1);
  assert.equal(f.git(['rev-parse', 'origin/main^2']).trim(), revision);
  const notice = mail(f).find(row => row.to === 'lead');
  assert.match(notice.text, /nip07-late.*smoke-1\/stderr/);
  assert.ok(existsSync(notice.text.match(/First failure: (.+\/stderr)/)[1]));
});

test('recursive bisection drops one bad entry among four and leaves the unshipped good entry queued', t => {
  const f = base(t);
  const first = handIn(f, 'first-good', 'first.txt', 'alice');
  const second = handIn(f, 'second-good', 'second.txt', 'bob');
  const bad = handIn(f, 'bad', 'smoke-fail.txt', 'charlie');
  const last = handIn(f, 'last-good', 'last.txt', 'dan');
  const run = f.train(['--automatic']);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const buildIds = smokes(f).map(row => row.build.trim());
  assert.deepEqual(buildIds, ['build 1', 'build 1', 'build 2', 'build 3', 'build 3', 'build 4', 'build 4', 'build 5']);
  assert.deepEqual(f.git(['rev-parse', 'origin/main^1^2', 'origin/main^2']).trim().split('\n'), [first, second]);
  assert.equal(f.git(['branch', '-r', '--contains', bad]), '');
  const notices = mail(f);
  assert.deepEqual(notices.map(row => row.to).sort(), ['alice', 'bob', 'charlie']);
  assert.match(notices.find(row => row.to === 'charlie').text, /nip07-late failed twice.*second-half-left/);
  assert.equal(deploys(f.events()).length, 1);
  const next = f.train(['--automatic']);
  assert.equal(next.status, 0, next.stdout + next.stderr);
  assert.equal(f.git(['rev-parse', 'origin/main^2']).trim(), last);
  assert.match(mail(f).at(-1).text, /Shipped last-good/);
});

test('the event log leaves out a line that is still being written', t => {
  const f = base(t);
  const log = join(f.root, 'tmp/actions.jsonl');
  const before = f.events().length;
  appendFileSync(log, '{"command":"served"}\n{"command":"mail","text":"half');
  assert.deepEqual(f.events().slice(before), [{ command: 'served' }]);
  appendFileSync(log, ' done"}\n');
  assert.deepEqual(f.events().at(-1), { command: 'mail', text: 'half done' });
});

test('a paused train occupies only one functional lane and excludes another publisher', async t => {
  const f = base(t);
  handIn(f, 'first-good', 'first.txt', 'alice');
  handIn(f, 'bad', 'smoke-fail.txt', 'bob');
  const resume = join(f.root, 'tmp/finish-full');
  const run = f.trainAsync(['--automatic'], { LAVA89_SHIP_TEST_PAUSE_SMOKE: resume });
  try {
    for (let n = 0; n < 600 && !smokes(f).length; n++) await delay(20);
    assert.equal(smokes(f).length, 1);
    const probe = name => spawnSync('/usr/bin/flock', ['-n', join(f.state, name + '.lock'), 'true']).status;
    assert.equal(probe('lkjstr-ship'), 1);
    assert.deepEqual([0, 1, 2].map(n => probe(`lava89-functional-${n}`)), [1, 0, 0]);
    const other = await f.trainAsync(['--automatic']);
    assert.match(other.stdout, /another train owns the controller/);
    assert.equal(deploys(f.events()).length, 0);
  } finally {
    writeFileSync(resume, '');
  }
  const result = await run;
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(deploys(f.events()).length, 1);
});
