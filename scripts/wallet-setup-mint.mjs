// Disposable CDK 0.18.1 mint, exclusively FakeWallet and SQLite. Never inherit a real mint configuration.
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';

export async function localMint(inputFeePpk = 0, reserveFeeMin) {
  const binary = resolve(process.env.LAVA89_CDK_MINTD ?? 'tmp/cdk-mintd/bin/cdk-mintd');
  if (!execFileSync(binary, ['--version'], { encoding: 'utf8' }).includes('0.18.1'))
    throw Error('expected pinned CDK mintd');
  const dir = await mkdtemp(join(tmpdir(), 'cdk-'));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('CDK_')),
  );
  // Fresh isolated seed, never logged; FakeWallet is the only compiled payment backend.
  env.CDK_MINTD_SEED = randomBytes(32).toString('hex');
  let child;
  async function close() {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((ok) => child.once('exit', ok));
      child.kill('SIGTERM');
      let timer;
      await Promise.race([
        exited,
        new Promise((ok) => {
          timer = setTimeout(() => {
            child.kill('SIGKILL');
            ok();
          }, 2000);
        }),
      ]);
      clearTimeout(timer);
    }
    await rm(dir, { recursive: true, force: true });
  }
  try {
    const port = await new Promise((ok, bad) => {
      const server = createServer();
      server.once('error', bad);
      server.listen(0, '127.0.0.1', () => {
        const p = server.address().port;
        server.close(() => ok(p));
      });
    });
    const origin = 'http://127.0.0.1:' + port,
      config = join(dir, 'config.toml');
    await writeFile(
      config,
      `[info]\nurl = "${origin}"\nlisten_host = "127.0.0.1"\nlisten_port = ${port}\nseed = "env:CDK_MINTD_SEED"\ninput_fee_ppk = ${inputFeePpk}\n[mint_info]\nname = "lava89 test mint"\n[payment_backend]\nbackend = "fakewallet"\n[fake_wallet]\n${reserveFeeMin === undefined ? '' : `reserve_fee_min = ${reserveFeeMin}\nfee_percent = 0.0\n`}[database]\nengine = "sqlite"\n`,
    );
    execFileSync(binary, ['-w', dir, 'config', 'init', '--new-mint', '--file', config], {
      env,
      stdio: 'ignore',
      timeout: 15000,
    });
    child = spawn(binary, ['-w', dir], { env, stdio: 'ignore' });
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) throw Error('local mint stopped');
      try {
        const r = await fetch(origin + '/v1/info', { signal: AbortSignal.timeout(500) });
        if (r.ok) return { origin, close };
      } catch {}
      await new Promise((ok) => setTimeout(ok, 50));
    }
    throw Error('local mint readiness timeout');
  } catch (error) {
    await close();
    throw error;
  }
}
