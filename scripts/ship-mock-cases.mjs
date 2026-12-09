import assert from 'node:assert/strict';
import test from 'node:test';
import { deploys, handIn, mail, smokes, trainFixture as base } from './ship-test-support.mjs';

const note = '保存した内容を安全に保ちます';

test('a red mock fact splits the candidate and names the failure to its author', t => {
  const f = base(t);
  const red = handIn(f, 'red', 'mock-smoke-fail.txt', 'bob');
  const good = handIn(f, 'green', 'green.txt', 'alice');
  const result = f.train([note]);
  assert.equal(result.status, 0, result.stdout + result.stderr + result.log);
  assert.equal(f.events().filter(row => row.args?.[0] === 'smoke:mock').length, 3);
  assert.equal(smokes(f).length, 1);
  assert.equal(deploys(f.events()).length, 1);
  assert.equal(f.git(['rev-parse', 'origin/main^2']).trim(), good);
  assert.equal(f.git(['branch', '-r', '--contains', red]), '');
  assert.match(mail(f).find(row => row.to === 'bob').text, /pnpm smoke:mock: Docs fold state survives reload/);
});

test('a mock smoke without a verdict stops the train and retains the hand-in', t => {
  const f = base(t);
  const pending = handIn(f, 'pending', 'mock-smoke-no-report.txt', 'alice');
  const result = f.train([note]);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /mock smoke stopped without a verdict/);
  assert.equal(deploys(f.events()).length, 0);
  assert.equal(mail(f).length, 0);
  assert.ok(f.git(['for-each-ref', '--format=%(objectname)', 'refs/lkjstr/train']).includes(pending));
});

test('a combined-only red mock fact reaches lead when both halves pass', t => {
  const f = base(t);
  const first = handIn(f, 'first', 'mock-smoke-first.txt', 'alice');
  const second = handIn(f, 'second', 'mock-smoke-second.txt', 'bob');
  const result = f.train([note]);
  assert.equal(result.status, 0, result.stdout + result.stderr + result.log);
  assert.equal(f.events().filter(row => row.args?.[0] === 'smoke:mock').length, 3);
  assert.equal(smokes(f).length, 2);
  assert.equal(deploys(f.events()).length, 1);
  assert.equal(f.git(['rev-parse', 'origin/main^2']).trim(), first);
  assert.ok(f.git(['for-each-ref', '--format=%(objectname)', 'refs/lkjstr/train']).includes(second));
  assert.equal(mail(f).filter(row => row.kind === 'blocked').length, 0);
  const notices = mail(f).filter(row => row.to === 'lead' && row.kind === 'fyi');
  assert.equal(notices.length, 1);
  assert.match(notices[0].text, /combined candidate: Docs fold state survives reload/);
});
