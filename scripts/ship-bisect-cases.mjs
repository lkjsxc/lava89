import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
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

test('an already waiting check can acquire both locks between train candidates', async t => {
  const f = base(t);
  handIn(f, 'first-good', 'first.txt', 'alice');
  handIn(f, 'bad', 'smoke-fail.txt', 'bob');
  const resume = join(f.root, 'tmp/finish-full');
  const run = f.trainAsync(['--automatic'], { LAVA89_SHIP_TEST_PAUSE_SMOKE: resume });
  for (let n = 0; n < 300 && !smokes(f).length; n++) await delay(20);
  assert.equal(smokes(f).length, 1);
  const worker = spawn('sh', ['-c', `
    exec 8>"$1/lkjstr-quiet.lock" 9>"$1/lkjstr-browser.lock"
    printf 'waiting\n'
    flock -w 8 8 && flock -n 9 || exit 1
    printf 'acquired\n'
    read -r release
  `, 'queued-check', f.state], { stdio: ['pipe', 'pipe', 'inherit'] });
  const closed = once(worker, 'close');
  const done = async () => {
    if (!worker.stdin.writableEnded) worker.stdin.end('release\n');
    await closed;
  };
  t.after(async () => { await done(); await run; });
  const [waiting] = await once(worker.stdout, 'data');
  assert.equal(String(waiting), 'waiting\n');
  // The full candidate is still paused while the waiting process enters flock.
  await delay(75);
  writeFileSync(resume, '');
  const [acquired] = await Promise.race([once(worker.stdout, 'data'), closed]);
  assert.equal(String(acquired), 'acquired\n');
  assert.deepEqual(smokes(f).map(row => row.build.trim()), ['build 1', 'build 1']);
  await done();
  assert.deepEqual(await closed, [0, null]);
  const result = await run;
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(deploys(f.events()).length, 1);
});
