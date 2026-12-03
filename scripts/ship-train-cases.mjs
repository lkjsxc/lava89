import assert from 'node:assert/strict';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { deploys, fixture, holdLock, mail, notices, smokes, waitForLockAttempt } from './ship-test-support.mjs';
const note = '保存した内容を安全に保ちます';
function handIn(f, branch, file, owner, check = ['git', 'diff', '--check', 'HEAD^1', 'HEAD'], content = `${branch}\n`) {
  f.git(['switch', '-c', branch, 'origin/main']);
  writeFileSync(join(f.root, file), content);
  f.git(['add', file]);
  f.git(['commit', '-m', branch]);
  const result = f.train(['--hand-in', '--', ...check], { LAVA89_SHIP_TEST_OWNER: owner });
  assert.equal(result.status, 0, result.stderr);
  return f.git(['rev-parse', 'HEAD']).trim();
}
const tagged = f => f.git(['rev-parse', 'v0.4.22^{}']).trim();
function base(t, options) {
  const f = fixture(t, options);
  f.git(['tag', '-a', 'v0.4.21', 'origin/main', '-m', 'previous installer']);
  f.git(['push', 'origin', 'refs/tags/v0.4.21']);
  return f;
}
test('one FIFO train drops a conflicting branch and a failed focus check before one release', t => {
  const f = base(t);
  const first = handIn(f, 'first', 'overlap.txt', 'chatgpt:alice');
  handIn(f, 'conflict', 'overlap.txt', 'bob');
  handIn(f, 'bad-focus', 'bad-focus.txt', 'charlie', ['false']);
  const last = handIn(f, 'last', 'independent.txt', 'dan');
  const result = f.train([note]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(smokes(f).length, 1);
  assert.equal(deploys(f.events()).length, 1);
  assert.equal(f.events().filter(x => x.ref === 'refs/heads/main').length, 1);
  assert.equal(f.events().filter(x => x.ref === 'refs/tags/v0.4.22').length, 1);
  assert.deepEqual(f.events().filter(x => x.command === 'lock').map(x => x.name), ['lkjstr-quiet', 'lkjstr-browser']);
  const main = f.git(['rev-parse', 'origin/main']).trim();
  assert.equal(tagged(f), main);
  assert.equal(f.git(['rev-parse', `${main}^2`]).trim(), last);
  assert.equal(f.git(['rev-parse', `${main}^1^2`]).trim(), first);
  const notices = Object.fromEntries(mail(f).map(row => [row.to, row.text]));
  assert.match(notices["chatgpt:alice"], /release 0+1, installer tag v0\.4\.22/);
  assert.match(notices.dan, /release 0+1, installer tag v0\.4\.22/);
  assert.match(notices.bob, /merge conflict/);
  assert.match(notices.charlie, /focused check failed/);
});

test('a red train checks each half once and publishes the exact retained green candidate', t => {
  const f = base(t);
  const good = handIn(f, 'green', 'green.txt', 'alice');
  handIn(f, 'red', 'smoke-fail.txt', 'bob');
  const result = f.train([note]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(smokes(f).map(event => event.build), ['build 1\n', 'build 2\n', 'build 3\n']);
  assert.equal(deploys(f.events()).length, 1);
  const main = f.git(['rev-parse', 'origin/main']).trim();
  assert.equal(tagged(f), main);
  assert.equal(f.git(['rev-parse', `${main}^2`]).trim(), good);
  const [, evidence] = result.stdout.match(/SHIPPED .*evidence=(.+)/) || [];
  assert.match(evidence, /first-half\/ship-/);
  assert.match(readFileSync(join(evidence, 'scripts.sha256'), 'utf8'), /\/ship-admission\.py\n/);
  assert.match(mail(f).find(row => row.to === 'bob').text, /pnpm smoke:served failed for its half/);
  assert.match(mail(f).find(row => row.to === 'alice').text, /installer tag v0\.4\.22/);
});

for (const [stage, marker] of [['check', 'check-fail.txt'], ['build:real', 'build-fail.txt'], ['package', 'package-fail.txt']]) {
  test(`a red pnpm ${stage} checks both halves and identifies the failed gate`, t => {
    const f = base(t);
    handIn(f, 'red', marker, 'bob');
    const good = handIn(f, 'green', 'green.txt', 'alice');
    const result = f.train([note]);
    assert.equal(result.status, 0, result.stdout + result.stderr + result.log);
    assert.equal(smokes(f).length, 1);
    assert.equal(deploys(f.events()).length, 1);
    assert.equal(f.git(['rev-parse', 'origin/main^2']).trim(), good);
    assert.ok(mail(f).find(row => row.to === 'bob').text.includes(`pnpm ${stage} failed for its half`));
    assert.match(mail(f).find(row => row.to === 'alice').text, /installer tag v0\.4\.22/);
  });
}

test('admission drops a slice whose merge exceeds the line limit before any build', t => {
  const f = base(t);
  const file = 'web/src/budget.ts';
  const source = readFileSync(join(f.root, file), 'utf8');
  const first = handIn(f, 'first', file, 'alice', undefined, source.replace('// Line 1\n', '// Line 1\n// First\n'));
  handIn(f, 'overflow', file, 'bob', undefined, source.replace('// Line 20\n', '// Line 20\n// Second\n'));
  const last = handIn(f, 'last', 'independent.txt', 'dan');
  const result = f.train([note]);
  assert.equal(result.status, 0, result.stdout + result.stderr + result.log);
  assert.equal(f.events().filter(row => row.command === 'pnpm' && row.args[0] === 'build:real').length, 1);
  assert.equal(smokes(f).length, 1);
  assert.equal(f.git(['rev-parse', 'origin/main^2']).trim(), last);
  assert.equal(f.git(['rev-parse', 'origin/main^1^2']).trim(), first);
  const dropped = mail(f).find(row => row.to === 'bob').text;
  assert.match(dropped, /static check failed/);
  const [, log] = dropped.match(/Evidence: (.+admission\.log)\./);
  assert.match(readFileSync(log, 'utf8'), /src\/budget\.ts: 301 lines \(max 300\)/);
});
for (const [marker, gate, failure] of [
  ['fmt-overlap.txt', 'cargo fmt', /cargo fmt fixture failed/],
  ['clippy-overlap.txt', 'cargo clippy', /cargo clippy fixture failed/],
  ['repo-overlap.txt', 'pnpm check:repo', /repo-overlap\.txt/],
  ['contract-overlap.txt', 'engine contract check', /invalid engine contract/],
  ['vitest-overlap.txt', 'web unit tests (Vitest)', /admission fixture detects combined changes/],
]) {
  test(`admission drops a slice that fails ${gate} before any build or smoke`, t => {
    const f = base(t);
    const first = handIn(f, 'trigger', 'admission-trigger.txt', 'alice');
    const red = handIn(f, 'red', marker, 'bob');
    const good = handIn(f, 'green', 'green.txt', 'alice');
    const result = f.train([note]);
    assert.equal(result.status, 0, result.stdout + result.stderr + result.log);
    assert.equal(f.events().filter(row => row.command === 'pnpm' && row.args[0] === 'build:real').length, 1);
    assert.equal(smokes(f).length, 1);
    assert.deepEqual(f.git(['rev-parse', 'origin/main^1^2', 'origin/main^2']).trim().split('\n'), [first, good]);
    assert.equal(f.git(['branch', '-r', '--contains', red]), '');
    const dropped = mail(f).find(row => row.to === 'bob').text;
    assert.ok(dropped.includes(`${gate} failed after merge`));
    if (marker === 'vitest-overlap.txt') assert.match(dropped, failure);
    const [, log] = dropped.match(/Evidence: (.+admission\.log)\./);
    assert.match(readFileSync(log, 'utf8'), failure);
  });
}
for (const [when, location] of [['root', 'root'], ['all', 'web'], ['second-half', 'web']]) {
  test(`an install failure (${when}) stops the train and leaves both slices queued for retry`, t => {
    const f = base(t);
    const redHalf = when === 'second-half';
    handIn(f, 'first', redHalf ? 'check-fail.txt' : 'first.txt', 'alice');
    handIn(f, 'last', 'last.txt', 'bob');
    const result = f.train([note], { LAVA89_SHIP_TEST_INSTALL_FAILURE: when });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.summary, /^Train stopped:/);
    assert.ok(result.summary.includes(`pnpm install --frozen-lockfile (${location})`));
    assert.equal(mail(f).length, 0);
    assert.equal(smokes(f).length, 0);
    const retry = f.train([note]);
    assert.equal(retry.status, 0, retry.stdout + retry.stderr);
    assert.equal(deploys(f.events()).length, 1);
    const delivered = mail(f);
    assert.deepEqual(delivered.map(row => row.to), ['alice', 'bob']);
    if (redHalf) assert.match(delivered[0].text, /pnpm check failed for its half/);
  });
}

test('mail failure can be retried without another smoke, deployment or tag', t => {
  const f = base(t);
  handIn(f, 'green', 'green.txt', 'alice');
  const first = f.train([note], { LAVA89_SHIP_TEST_MAIL_FAILURE: 'alice' });
  assert.equal(first.status, 1, first.stdout + first.stderr);
  assert.match(first.summary, /^SHIPPED /);
  assert.match(first.stderr, /core_unavailable/);
  const retry = f.train([note]);
  assert.equal(retry.status, 0, retry.stdout + retry.stderr);
  assert.equal(smokes(f).length, 1);
  assert.equal(deploys(f.events()).length, 1);
  assert.deepEqual(mail(f).map(row => row.to), ['alice', 'alice']);
  assert.equal(mail(f)[0].text, mail(f)[1].text);
});

test('a refused closed-owner notice retries its fallback to lead and clears the queue on success', t => {
  const f = base(t);
  const owner = 'chatgpt:alice';
  handIn(f, 'green', 'green.txt', owner);
  const closed = { LAVA89_SHIP_TEST_MAIL_CLOSED: owner };
  const first = f.train([note], { ...closed, LAVA89_SHIP_TEST_MAIL_FAILURE: 'lead' });
  assert.equal(first.status, 1, first.stdout + first.stderr);
  assert.match(first.summary, /^SHIPPED /);
  const retry = f.train(['--automatic'], closed);
  assert.equal(retry.status, 0, retry.stdout + retry.stderr);
  const [original, fallback, ...replayed] = mail(f);
  assert.equal(original.to, owner);
  assert.equal(fallback.to, 'lead');
  assert.notEqual(fallback.id, original.id);
  assert.equal(fallback.text, `Train notice for closed owner ${owner}: ${original.text}`);
  assert.deepEqual(replayed, [original, fallback]);
  const after = f.train(['--automatic'], closed);
  assert.equal(after.status, 0, after.stdout + after.stderr);
  assert.match(after.stdout, /^No hand-ins or unfinished publication/);
  assert.equal(mail(f).length, 4);
  assert.equal(deploys(f.events()).length, 1);
});

test('a rejected installer tag is recoverable from the verified ship receipt', t => {
  const f = base(t);
  handIn(f, 'green', 'green.txt', 'alice');
  const rejection = join(f.origin, 'reject-tag');
  writeFileSync(rejection, 'reject');
  const first = f.train([note]);
  assert.equal(first.status, 1, first.stdout + first.stderr);
  assert.match(first.summary, /^Live verified .*installer publication pending/);
  assert.equal(mail(f).length, 0);
  unlinkSync(rejection);
  const retry = f.train([note]);
  assert.equal(retry.status, 0, retry.stdout + retry.stderr);
  assert.equal(tagged(f), f.git(['rev-parse', 'origin/main']).trim());
  assert.equal(smokes(f).length, 1);
  assert.equal(deploys(f.events()).length, 1);
  assert.equal(mail(f).length, 1);
});

test('automatic ticks skip an empty queue and defer when the lock budget expires', async t => {
  const f = base(t, { automaticLockWait: 2 });
  const empty = f.train(['--automatic']);
  assert.equal(empty.status, 0, empty.stdout + empty.stderr);
  assert.equal(f.events().some(row => row.command === 'lock'), false);
  handIn(f, 'first-subject', 'first.txt', 'alice');
  handIn(f, 'failed-subject', 'bad.txt', 'bob', ['false']);
  handIn(f, 'last-subject', 'last.txt', 'charlie');
  for (const lock of ['lkjstr-quiet', 'lkjstr-browser', 'lkjstr-ship']) {
    const release = await holdLock(t, f.state, lock);
    try {
      const busy = await f.trainAsync(['--automatic']);
      assert.equal(busy.status, 0, busy.stdout + busy.stderr);
      assert.match(busy.stdout, /^Train deferred while a shared release lock is busy\./m);
    } finally {
      await release();
    }
  }
  assert.equal(smokes(f).length, 0);
  assert.equal(deploys(f.events()).length, 0);
  const result = f.train(['--automatic']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(smokes(f).length, 1);
  assert.equal(deploys(f.events()).length, 1);
  assert.match(notices(f.events())[0].args[1], /first-subject、last-subject/);
  assert.doesNotMatch(notices(f.events())[0].args[1], /failed-subject/);
});

test('automatic waits for quiet and ship locks that free within one budget', async t => {
  const f = base(t, { automaticLockWait: 4 });
  handIn(f, 'green', 'green.txt', 'alice');
  const quiet = await holdLock(t, f.state, 'lkjstr-quiet');
  const ship = await holdLock(t, f.state, 'lkjstr-ship');
  const run = f.trainAsync(['--automatic']);
  try {
    const quietAttempt = await waitForLockAttempt(f, 'lkjstr-quiet');
    assert.ok(quietAttempt.wait > 0);
    await delay(1100);
    await quiet();
    assert.equal((await waitForLockAttempt(f, 'lkjstr-browser')).wait, 0);
    const shipAttempt = await waitForLockAttempt(f, 'lkjstr-ship');
    assert.ok(shipAttempt.wait > 0 && shipAttempt.wait < quietAttempt.wait);
    await ship();
    const { status, stdout, stderr } = await run;
    assert.equal(status, 0, stdout + stderr);
    assert.match(stdout, /^SHIPPED /m);
  } finally {
    await Promise.all([quiet(), ship(), run]);
  }
});
