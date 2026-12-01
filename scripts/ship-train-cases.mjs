import assert from 'node:assert/strict';
import { unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { deploys, fixture, notices } from './ship-test-support.mjs';

const note = '保存した内容を安全に保ちます';

function handIn(f, branch, file, owner, check = ['git', 'diff', '--check', 'HEAD^1', 'HEAD']) {
  f.git(['switch', '-c', branch, 'origin/main']);
  writeFileSync(join(f.root, file), `${branch}\n`);
  f.git(['add', file]);
  f.git(['commit', '-m', branch]);
  const result = f.train(['--hand-in', '--', ...check], { LKJSTR_SHIP_TEST_OWNER: owner });
  assert.equal(result.status, 0, result.stderr);
  return f.git(['rev-parse', 'HEAD']).trim();
}

const smokes = f => f.events().filter(row => row.command === 'served');
const mail = f => f.events().filter(row => row.command === 'mail');
const tagged = f => f.git(['rev-parse', 'v0.4.22^{}']).trim();

function base(t) {
  const f = fixture(t);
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
  assert.match(mail(f).find(row => row.to === 'bob').text, /browser smoke failed for its half/);
  assert.match(mail(f).find(row => row.to === 'alice').text, /installer tag v0\.4\.22/);
});

test('mail failure can be retried without another smoke, deployment or tag', t => {
  const f = base(t);
  handIn(f, 'green', 'green.txt', 'alice');
  const first = f.train([note], { LKJSTR_SHIP_TEST_MAIL_FAILURE: 'alice' });
  assert.equal(first.status, 1, first.stdout + first.stderr);
  assert.match(first.summary, /^SHIPPED /);
  const retry = f.train([note]);
  assert.equal(retry.status, 0, retry.stdout + retry.stderr);
  assert.equal(smokes(f).length, 1);
  assert.equal(deploys(f.events()).length, 1);
  assert.equal(mail(f).length, 2);
  assert.equal(mail(f)[0].text, mail(f)[1].text);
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

test('automatic ticks skip empty and busy runs, then announce only included commit subjects', t => {
  const f = base(t);
  const empty = f.train(['--automatic']);
  assert.equal(empty.status, 0, empty.stdout + empty.stderr);
  assert.equal(f.events().some(row => row.command === 'lock'), false);
  handIn(f, 'first-subject', 'first.txt', 'alice');
  handIn(f, 'failed-subject', 'bad.txt', 'bob', ['false']);
  handIn(f, 'last-subject', 'last.txt', 'charlie');
  for (const lock of ['lkjstr-quiet', 'lkjstr-browser']) {
    const busy = f.train(['--automatic'], { LKJSTR_SHIP_TEST_BUSY_LOCK: lock });
    assert.equal(busy.status, 0, busy.stdout + busy.stderr);
    assert.match(busy.stdout, /deferred/);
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
