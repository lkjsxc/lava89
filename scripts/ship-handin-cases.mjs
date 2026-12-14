import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fixture, holdLock } from './ship-test-support.mjs';

const queue = f => join(f.root, '.git/lkjstr-train');
const handIn = (f, check = ['true'], env) => f.train(['--hand-in', '--', ...check], env);
const pending = f => readdirSync(queue(f)).filter(name => /^\d.*\.json$/.test(name)).sort()
  .map(name => JSON.parse(readFileSync(join(queue(f), name), 'utf8')));
const refs = f => f.git(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/lkjstr/train/']);

function commit(f, file, contents = 'change\n') {
  writeFileSync(join(f.root, file), contents);
  f.git(['add', file]);
  f.git(['commit', '-m', file]);
}

for (const [file, contents, env, gate, diagnostic] of [
  ['web/src/budget.ts', '// line\n'.repeat(301), {}, /frontend static check/, /budget\.ts: 302 lines/],
  ['fmt-fail.txt', '', {}, /cargo fmt/, /cargo fmt fixture failed/],
  ['clippy-fail.txt', '', {}, /cargo clippy/, /cargo clippy fixture failed/],
  ['repo-fail.txt', '', {}, /pnpm check:repo/, /failed check:repo: repo-fail\.txt/],
  ['install-fail.txt', '', { LAVA89_SHIP_TEST_INSTALL_FAILURE: 'root' }, /pnpm install --frozen-lockfile/, /root install fixture failed/],
  ['contract-fail.txt', '', {}, /engine contract check/, /invalid engine contract/],
]) {
  test(`a red ${gate.source} refuses hand-in before writing the queue or a train ref`, t => {
    const f = fixture(t);
    commit(f, file, contents);
    const refused = handIn(f, ['true'], env);
    assert.equal(refused.status, 1, refused.stdout + refused.stderr);
    assert.match(refused.stderr.split('\n')[0], gate);
    assert.match(refused.stderr, diagnostic);
    assert.equal(existsSync(queue(f)), false);
    assert.equal(refs(f), '');
    assert.equal(f.git(['status', '--porcelain']), '');
    assert.equal(f.git(['worktree', 'list', '--porcelain']).match(/^worktree /gm).length, 1);
  });
}

test('re-hand-in supersedes every older pending entry for its branch and preserves another branch', t => {
  const f = fixture(t);
  f.git(['switch', '-c', 'repeat']);
  assert.equal(handIn(f).status, 0);
  const [first] = pending(f);
  commit(f, 'second.txt');
  const legacy = { ...first, id: `${first.id.split('-')[0]}-legacy`, revision: f.git(['rev-parse', 'HEAD']).trim() };
  writeFileSync(join(queue(f), `${legacy.id}.json`), JSON.stringify(legacy));
  f.git(['update-ref', `refs/lkjstr/train/${legacy.id}`, legacy.revision]);
  f.git(['switch', '-c', 'other', 'origin/main']);
  commit(f, 'other.txt');
  assert.equal(handIn(f).status, 0);
  const other = pending(f).find(entry => entry.branch === 'other');
  f.git(['switch', 'repeat']);
  commit(f, 'repo-fail.txt');
  const before = { entries: pending(f), refs: refs(f) };
  assert.equal(handIn(f).status, 1);
  assert.deepEqual({ entries: pending(f), refs: refs(f) }, before);
  f.git(['revert', '--no-edit', 'HEAD']);
  const revision = f.git(['rev-parse', 'HEAD']).trim();
  const result = handIn(f);
  assert.equal(result.status, 0, result.stderr);
  for (const { id, revision } of [first, legacy]) assert.ok(result.stdout.includes(`Superseded ${id} (${revision})`));
  const entries = pending(f);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0], other);
  assert.equal(entries[1].revision, revision);
  assert.equal(refs(f), entries.map(entry => `refs/lkjstr/train/${entry.id} ${entry.revision}\n`).join(''));
});

test('hand-in reuses a Cargo target outside its disposable checkout', t => {
  const f = fixture(t);
  const target = join(f.root, 'target');
  const result = handIn(f, ['true'], { CARGO_TARGET_DIR: '' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(f.events().filter(row => row.command === 'cargo').map(row => row.target), [target, target]);
});

test('re-hand-in keeps the active snapshot and replaces a later entry for the same branch', async t => {
  const f = fixture(t);
  const started = join(f.root, 'tmp/check-started');
  const release = join(f.root, 'tmp/check-release');
  const heldCheck = ['sh', '-c', ': > "$1"; while [ ! -f "$2" ]; do /bin/sleep 0.02; done; exit 1',
    'held-check', started, release];
  assert.equal(handIn(f, heldCheck).status, 0);
  const [first] = pending(f);
  const run = f.trainAsync(['hold candidate'], { CARGO_TARGET_DIR: join(f.root, 'tmp/train-target') });
  try {
    const deadline = performance.now() + 5000;
    while (!existsSync(started) && performance.now() < deadline) await delay(20);
    assert.ok(existsSync(started), 'train should reach its focused check');
    commit(f, 'after-snapshot.txt');
    assert.equal(handIn(f).status, 0);
    const [, second] = pending(f);
    commit(f, 'replace-later.txt');
    const replacement = handIn(f);
    assert.equal(replacement.status, 0, replacement.stderr);
    assert.ok(replacement.stdout.includes(`Superseded ${second.id} (${second.revision})`));
    const [held, next] = pending(f);
    assert.deepEqual(held, first);
    assert.equal(refs(f), [first, next].map(entry => `refs/lkjstr/train/${entry.id} ${entry.revision}\n`).join(''));
    writeFileSync(release, '');
    const result = await run;
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /focused check failed/);
    assert.deepEqual(pending(f), [next]);
  } finally {
    writeFileSync(release, '');
    await run;
  }
});

test('a ship lock held by a controller without a snapshot preserves its possible inputs', async t => {
  const f = fixture(t);
  assert.equal(handIn(f).status, 0);
  const [first] = pending(f);
  const release = await holdLock(t, f.state, 'lkjstr-ship');
  try {
    commit(f, 'replacement.txt');
    assert.equal(handIn(f).status, 0);
    assert.deepEqual(pending(f)[0], first);
    assert.equal(pending(f).length, 2);
  } finally {
    await release();
  }
});
