import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const source = dirname(fileURLToPath(import.meta.url));
const temporary = join(source, '../tmp');
mkdirSync(temporary, { recursive: true });
const realGit = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
const quote = value => `'${value.replaceAll("'", "'\\''")}'`;
export function fixture(t, options = {}) {
  const base = mkdtempSync(join(temporary, 'ship-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'work');
  const origin = join(base, 'remote.git');
  const state = join(base, 'state');
  for (const path of [root, join(root, 'scripts'), join(root, 'web/scripts'), join(root, 'tmp'), join(root, '.test-bin')]) {
    mkdirSync(path, { recursive: true });
  }
  for (const name of ['ship.sh', 'nostr-enqueue.mjs', 'ship-clean.mjs', 'ship-receipt.mjs', 'ship-fixture.mjs',
    'ship-fixture-change.mjs', 'ship-fixture-cargo.mjs', 'ship-fixture-mail.mjs', 'ship-fixture-vitest.mjs', 'ship-fixture-watchdog.mjs', 'ship-fixture-scenarios.mjs', 'ship-fixture-mock.mjs',
    'ship-run.sh', 'ship-smoke.py', 'ship-archive.py',
    'ship-train.py', 'ship-queue.py', 'ship-admission.py', 'ship-bisect.py', 'ship-smoke-retry.py', 'ship-mock-compare.py', 'native-release.py']) {
    copyFileSync(join(source, name), join(root, 'scripts', name));
  }
  if (options.automaticLockWait) {
    const path = join(root, 'scripts/ship-queue.py');
    const source = readFileSync(path, 'utf8');
    const limit = /^AUTOMATIC_LOCK_WAIT = .+$/m;
    assert.match(source, limit);
    writeFileSync(path, source.replace(limit, `AUTOMATIC_LOCK_WAIT = ${options.automaticLockWait}`));
    writeFileSync(join(root, '.test-bin/flock'), `#!/bin/sh
printf '{"command":"lock","name":"lkjstr-ship","wait":%s}\\n' "$2" >> "$LAVA89_SHIP_TEST_ROOT/tmp/actions.jsonl"
exec /usr/bin/flock "$@"
`, { mode: 0o755 });
  }
  writeFileSync(join(root, 'scripts/engine-contract.test.mjs'), `
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
test('contract fixture', () => {
  const overlap = existsSync('admission-trigger.txt') && existsSync('contract-overlap.txt');
  assert.equal(overlap || existsSync('contract-fail.txt'), false, 'invalid engine contract');
});
`);
  mkdirSync(join(root, '.github/workflows'), { recursive: true });
  writeFileSync(join(root, '.github/workflows/native-release.yml'), 'name: fixture\n');
  for (const name of ['check.ts', 'smoke-output.ts', 'smoke-real-results.mjs']) {
    const file = join('web/scripts', name);
    copyFileSync(join(source, '..', file), join(root, file));
  }
  mkdirSync(join(root, 'web/src'));
  mkdirSync(join(root, 'web/tests'));
  writeFileSync(join(root, 'web/tests/.keep'), '');
  writeFileSync(join(root, 'web/src/budget.ts'), Array.from({ length: 298 }, (_, i) => `// Line ${i + 1}\n`).join(''));
  if (options.mutableDriver) {
    const path = join(root, 'scripts/ship-run.sh');
    const script = readFileSync(path, 'utf8');
    const marker = "FIRST=$(deploy first) || fail 'host deployment did not finish; inspect its receipt and current release'\n";
    assert.ok(script.includes(marker));
    writeFileSync(path, script.replace(marker, `${marker}${'# fixture buffer boundary\n'.repeat(4096)}`));
  }
  if (options.watchdog) {
    const path = join(root, 'scripts/ship-run.sh');
    const source = readFileSync(path, 'utf8');
    const deadline = '"$ATTEMPT" 2400 60 pnpm smoke:served';
    assert.ok(source.includes(deadline));
    writeFileSync(path, source.replace(deadline, '"$ATTEMPT" 1.5 0.75 pnpm smoke:served'));
  }
  writeFileSync(join(root, '.gitignore'), '/dist/\n/tmp/\n/target/\n/.test-bin/\nnode_modules\n');
  writeFileSync(join(root, 'web/keep'), 'test build output is produced by the fixture');
  writeFileSync(join(root, 'tracked.txt'), 'before');
  const git = args => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Shipping test']);
  git(['config', 'user.email', 'shipping-test@example.invalid']);
  if (options.mockBaseRed) writeFileSync(join(root, 'mock-smoke-base-fail.txt'), 'base failure');
  git(['add', '.']);
  git(['commit', '-qm', 'Initial fixture']);
  git(['init', '--bare', '-q', origin]);
  git(['remote', 'add', 'origin', origin]);
  git(['push', '-qu', 'origin', 'main']);
  const hook = `#!/bin/sh\nwhile read -r before after ref; do\n` +
    `printf '{"command":"push","ref":"%s"}\\n' "$ref" >> ${quote(join(root, 'tmp/actions.jsonl'))}\n` +
    `test ! -f ${quote(join(origin, 'reject-push'))} || exit 1\n` +
    `case "$ref" in refs/tags/*) test ! -f ${quote(join(origin, 'reject-tag'))} || exit 1 ;; esac\ndone\n`;
  writeFileSync(join(origin, 'hooks/pre-receive'), hook, { mode: 0o755 });
  writeFileSync(join(root, 'tracked.txt'), 'tested candidate');
  git(['commit', '-qam', 'Candidate fixture']);
  if (options.rejectPush) writeFileSync(join(origin, 'reject-push'), 'reject');
  const authEnv = {};
  const authDefault = join(base, 'login/.config/gh');
  const authXdg = join(base, 'redirected/gh');
  const authCustom = join(base, 'custom-gh');
  if (options.auth) {
    for (const directory of [authDefault, authXdg, authCustom]) mkdirSync(directory, { recursive: true });
    const chosen = options.auth === 'explicit' ? authCustom : options.auth === 'xdg' ? authXdg : authDefault;
    if (options.auth !== 'missing') writeFileSync(join(chosen, 'hosts.yml'), 'synthetic credential fixture');
    Object.assign(authEnv, { HOME: join(base, 'login'), XDG_CONFIG_HOME: join(base, 'redirected'),
      GH_CONFIG_DIR: options.auth === 'explicit' ? authCustom : '', LAVA89_SHIP_TEST_REAL_GIT: realGit,
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
  }
  for (const name of ['pnpm', 'ssh', 'desk', 'crew', 'cargo', 'sleep', 'sha256sum', 'cp', 'date', ...(options.auth ? ['git', 'credential-fixture'] : [])]) {
    writeFileSync(join(root, '.test-bin', name), `#!${process.execPath}\nimport ${JSON.stringify(join(root, 'scripts/ship-fixture.mjs'))};\n`, { mode: 0o755 });
  }
  const lock = join(state, 'lkjstr-ship.lock');
  if (options.localLockBusy) {
    mkdirSync(state);
    // Keep the real lock through the driver invocation and shorten its wait in the fixture.
    writeFileSync(join(root, '.test-bin/flock'), '#!/bin/bash\nprintf "%s\\n" "$*"\nexec /usr/bin/flock -n "$3"\n', { mode: 0o755 });
  }
  const events = () => existsSync(join(root, 'tmp/actions.jsonl'))
    ? readFileSync(join(root, 'tmp/actions.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  const runCommand = (ship, env = {}, background = false) => {
    const parent = options.ignoreSigchld ? ['python3', '-I', '-c',
      'import os, signal, sys; signal.signal(signal.SIGCHLD, signal.SIG_IGN); os.execvp(sys.argv[1], sys.argv[1:])'] : [];
    const launcher = options.localLockBusy ? ['/usr/bin/flock', '--close', lock, ...ship] : ship;
    const [command, ...args] = [...parent, ...launcher];
    const vitestEnv = options.vitest ? { LAVA89_SHIP_TEST_VITEST_MODULES: join(source, '../web/node_modules') } : {};
    const commandEnv = { ...process.env, PATH: `${join(root, '.test-bin')}:${process.env.PATH}`,
      CARGO_TARGET_DIR: join(root, 'target'), LKJSTR_SHIP_STATE_DIR: state, LAVA89_SHIP_TEST_ROOT: root, ...authEnv, ...vitestEnv, ...env };
    // An independent Node test command must report its own failure through its exit status.
    delete commandEnv.NODE_TEST_CONTEXT;
    const spawnOptions = { cwd: root, encoding: 'utf8', timeout: 30_000, env: commandEnv };
    const contents = name => existsSync(join(root, 'tmp', name)) ? readFileSync(join(root, 'tmp', name), 'utf8') : '';
    const collect = result => ({ ...result, summary: contents('ship.out'), log: contents('ship.log') });
    if (background) {
      return new Promise(resolve => execFile(command, args, spawnOptions, (error, stdout, stderr) =>
        resolve(collect({ status: error ? error.code : 0, stdout, stderr }))));
    }
    return collect(spawnSync(command, args, spawnOptions));
  };
  const run = (mode = '', env = {}) => {
    const revision = git(['rev-parse', 'HEAD']).trim();
    return runCommand(['bash', '-c', git(['show', `${revision}:scripts/ship-run.sh`]), 'ship-run',
      '保存した内容を安全に保ちます', mode, root, revision], env);
  };
  const train = (args, env) => runCommand(['bash', 'scripts/ship.sh', ...args], env);
  const trainAsync = (args, env) => runCommand(['bash', 'scripts/ship.sh', ...args], env, true);
  return { root, origin, state, git, events, run, train, trainAsync, authDefault, authXdg, authCustom };
}

export function handIn(f, branch, file, owner, check = ['git', 'diff', '--check', 'HEAD^1', 'HEAD'], content = `${branch}\n`) {
  f.git(['switch', '-c', branch, 'origin/main']);
  writeFileSync(join(f.root, file), content);
  f.git(['add', file]);
  f.git(['commit', '-m', branch]);
  const result = f.train(['--hand-in', '--', ...check], { LAVA89_SHIP_TEST_OWNER: owner });
  assert.equal(result.status, 0, result.stderr);
  return f.git(['rev-parse', 'HEAD']).trim();
}

export function trainFixture(t, options) {
  const f = fixture(t, options);
  f.git(['tag', '-a', 'v0.4.21', 'origin/main', '-m', 'previous installer']);
  f.git(['push', 'origin', 'refs/tags/v0.4.21']);
  return f;
}

export async function holdLock(t, state, name) {
  mkdirSync(state, { recursive: true });
  const holder = spawn('/usr/bin/flock', ['-w', '5', join(state, name + '.lock'), 'sh', '-c',
    'printf "held\\n"; read -r release || :'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const closed = once(holder, 'close');
  const release = async () => {
    if (!holder.stdin.writableEnded) holder.stdin.end();
    assert.deepEqual(await closed, [0, null]);
  };
  t.after(release);
  const [ready] = await Promise.race([once(holder.stdout, 'data'), closed]);
  assert.equal(String(ready), 'held\n');
  return release;
}

export async function waitForLockAttempt(f, name) {
  const until = performance.now() + 3000;
  while (performance.now() < until) {
    const attempt = f.events().find(row => row.command === 'lock' && row.name === name);
    if (attempt) return attempt;
    await delay(20);
  }
  assert.fail(`train did not attempt the ${name} lock`);
}
export const deploys = events => events.filter(row => row.command === 'ssh' && row.action.includes('ops/lkjstr.py deploy'));
export const notices = events => events.filter(row => row.command === 'desk');
export const smokes = f => f.events().filter(row => row.command === 'served');
export const mail = f => f.events().filter(row => row.command === 'mail');

export const retained = f => {
  const names = readdirSync(join(f.root, 'tmp')).filter(name => /^ship-\d/.test(name));
  assert.equal(names.length, 1);
  return join(f.root, 'tmp', names[0]);
};
