import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { deploys, handIn, mail, smokes, trainFixture as base } from './ship-test-support.mjs';

const note = '保存した内容を安全に保ちます';

test('a red mock fact splits the candidate and names the failure to its author', t => {
  const f = base(t);
  const red = handIn(f, 'red', 'mock-smoke-fail.txt', 'bob');
  const good = handIn(f, 'green', 'green.txt', 'alice');
  const result = f.train([note]);
  assert.equal(result.status, 0, result.stdout + result.stderr + result.log);
  assert.equal(f.events().filter(row => row.args?.[0] === 'smoke:mock').length, 3);
  assert.equal(f.events().filter(row => row.command === 'mock-base-steps').length, 2);
  assert.equal(smokes(f).length, 1);
  assert.equal(deploys(f.events()).length, 1);
  assert.equal(f.git(['rev-parse', 'origin/main^2']).trim(), good);
  assert.equal(f.git(['branch', '-r', '--contains', red]), '');
  assert.match(mail(f).find(row => row.to === 'bob').text, /pnpm smoke:mock: desktop: Docs fold state survives reload/);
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
  assert.match(notices[0].text, /combined candidate: desktop: Docs fold state survives reload/);
});

test('a matching base failure admits the head and reports both evidence paths once', t => {
  const f = base(t, { mockBaseRed: true });
  const head = handIn(f, 'good-with-base-red', 'green.txt', 'alice');
  const result = f.train([note]);
  assert.equal(result.status, 0, result.stdout + result.stderr + result.log);
  assert.equal(f.git(['rev-parse', 'origin/main^2']).trim(), head);
  assert.equal(f.events().filter(row => row.args?.[0] === 'smoke:mock').length, 1);
  assert.equal(f.events().filter(row => row.command === 'mock-base-steps').length, 1);
  assert.equal(deploys(f.events()).length, 1);
  const notices = mail(f).filter(row => row.to === 'lead' && row.kind === 'fyi');
  assert.equal(notices.length, 1);
  assert.match(notices[0].text, /base failure at [a-f0-9]+: desktop: Docs fold state survives reload/);
  const paths = [...notices[0].text.matchAll(/(?:Head|Base): (\S+\.json)\./g)].map(match => match[1]);
  assert.equal(paths.length, 2);
  for (const path of paths) {
    assert.ok(existsSync(path));
    assert.equal(JSON.parse(readFileSync(path)).steps.desktop.facts[0][1], false);
  }
  assert.equal(mail(f).filter(row => row.kind === 'blocked').length, 0);
});

test('a passing head still runs the full mock gate once and does not compare the base', t => {
  const f = base(t);
  const head = handIn(f, 'green', 'green.txt', 'alice');
  const result = f.train([note]);
  assert.equal(result.status, 0, result.stdout + result.stderr + result.log);
  assert.equal(f.git(['rev-parse', 'origin/main^2']).trim(), head);
  assert.equal(f.events().filter(row => row.args?.[0] === 'smoke:mock').length, 1);
  assert.equal(f.events().filter(row => row.command === 'mock-base-steps').length, 0);
  assert.equal(mail(f).filter(row => row.to === 'lead').length, 0);
  assert.equal(deploys(f.events()).length, 1);
});

test('a second candidate-only failed fact is not waived by a matching base failure', t => {
  const f = base(t, { mockBaseRed: true });
  const red = handIn(f, 'red', 'mock-smoke-other-fail.txt', 'bob');
  const good = handIn(f, 'green', 'green.txt', 'alice');
  const result = f.train([note]);
  assert.equal(result.status, 0, result.stdout + result.stderr + result.log);
  assert.equal(f.git(['rev-parse', 'origin/main^2']).trim(), good);
  assert.equal(f.git(['branch', '-r', '--contains', red]), '');
  const baseNotices = mail(f).filter(row => row.to === 'lead' && row.text.includes('mock smoke base failure'));
  assert.equal(baseNotices.length, 1, JSON.stringify(mail(f)));
  assert.match(mail(f).find(row => row.to === 'bob').text, /desktop: another fact fails/);
  assert.equal(f.events().filter(row => row.command === 'mock-base-steps').length, 3);
});

test('a base abort before the failed fact is unresolved, not a dropped head', t => {
  const f = base(t);
  const pending = handIn(f, 'pending', 'mock-smoke-fail.txt', 'alice');
  const result = f.train([note], { LAVA89_SHIP_TEST_MOCK_BASE_INCOMPLETE: '1' });
  assert.equal(result.status, 1, result.stdout + result.stderr + result.log);
  assert.match(result.stdout, /mock smoke base comparison is incomplete/);
  assert.equal(deploys(f.events()).length, 0);
  assert.equal(mail(f).length, 0);
  assert.ok(f.git(['for-each-ref', '--format=%(objectname)', 'refs/lkjstr/train']).includes(pending));
});

test('a head-only failure that passes its one rerun is admitted as a flake and named to lead', t => {
  const f = base(t);
  const head = handIn(f, 'flaky', 'mock-smoke-flaky.txt', 'alice');
  const result = f.train([note]);
  assert.equal(result.status, 0, result.stdout + result.stderr + result.log);
  assert.equal(f.git(['rev-parse', 'origin/main^2']).trim(), head);
  assert.equal(f.events().filter(row => row.args?.[0] === 'smoke:mock').length, 1);
  assert.equal(f.events().filter(row => row.command === 'mock-base-steps').length, 1);
  const reruns = f.events().filter(row => row.command === 'mock-head-rerun');
  assert.equal(reruns.length, 1);
  assert.deepEqual(reruns[0].selected, ['desktop']);
  assert.match(result.stdout + result.log, /Rerunning failed mock steps the base passed, once: desktop/);
  assert.match(result.stdout + result.log, /Admitted mock flake after one passing rerun: desktop: Docs fold state survives reload/);
  assert.equal(deploys(f.events()).length, 1);
  const notices = mail(f).filter(row => row.to === 'lead' && row.kind === 'fyi');
  assert.equal(notices.length, 1, JSON.stringify(mail(f)));
  assert.match(notices[0].text, /mock smoke flake admitted at [a-f0-9]+: desktop: Docs fold state survives reload/);
  assert.equal(mail(f).filter(row => row.kind === 'blocked').length, 0);
});

test('a real head failure is rerun once and still dropped', t => {
  const f = base(t);
  const red = handIn(f, 'red', 'mock-smoke-fail.txt', 'bob');
  const result = f.train([note]);
  assert.equal(result.status, 1, result.stdout + result.stderr + result.log);
  assert.match(result.stdout, /NOT SHIPPED: no green candidate/);
  assert.equal(f.git(['branch', '-r', '--contains', red]), '');
  assert.equal(f.events().filter(row => row.command === 'mock-head-rerun').length, 1);
  assert.doesNotMatch(result.stdout + result.log, /Admitted mock flake/);
  assert.equal(deploys(f.events()).length, 0);
  assert.match(mail(f).find(row => row.to === 'bob').text, /pnpm smoke:mock: desktop: Docs fold state survives reload/);
});
