// Canonical gate: repo rules + tsc + biome + vitest. Prints one "ok check" line or the failures.
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

process.chdir(new URL('..', import.meta.url).pathname);
const staticOnly = process.argv.includes('--static-only');
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const MAX_LINES = 300;
/** Data, not logic: the contract, the string tables and the mock's fixtures may run longer. */
const LONG =
  /^(src\/(engine\/protocol\.ts|shared\/strings-(en|ja)\.ts|engine\/mock\/fixtures)|scripts\/smoke\.ts)/;
const problems: string[] = [];
for (const f of [...walk('src'), ...walk('scripts'), ...walk('tests')]) {
  if (!/\.(ts|css|html)$/.test(f)) continue;
  const text = readFileSync(f, 'utf8');
  const lines = text.split('\n').length;
  if (lines > MAX_LINES && !LONG.test(f)) problems.push(`${f}: ${lines} lines (max ${MAX_LINES})`);
  if (!f.startsWith('src/') || !f.endsWith('.ts')) continue;
  if (/^\s*(export\s+)?class\s/m.test(text))
    problems.push(`${f}: class declaration (use create* factories)`);
  if (/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write/.test(text))
    problems.push(`${f}: HTML string sink (build DOM with h())`);
  if (!f.startsWith('src/engine/')) {
    if (/\bnew WebSocket\b/.test(text)) problems.push(`${f}: sockets belong to the engine`);
    // The translation Worker stores only pinned model files in its own database.
    if (f !== 'src/shared/translation-store.ts' && /\bindexedDB\b/.test(text))
      problems.push(`${f}: the event store belongs to the engine`);
  }
}

const run = (name: string, cmd: string): void => {
  try {
    execSync(cmd, { stdio: 'pipe' });
  } catch (e) {
    // A failure summary prints last; a killed worker leaves no summary, so say how it ended.
    const err = e as {
      stdout?: Buffer;
      stderr?: Buffer;
      status?: number | null;
      signal?: string | null;
    };
    const ended = err.signal ? `signal ${err.signal}` : `exit ${err.status ?? 'unknown'}`;
    const out = String(err.stdout ?? '');
    problems.push(
      `${name} failed (${ended}):\n${String(err.stderr ?? '').slice(-6000)}${out.length > 6000 ? '…' : ''}${out.slice(-6000)}`,
    );
  }
};
if (!staticOnly) {
  const { runBiome } = await import('./check-biome.ts');
  run('tsc', 'node_modules/.bin/tsc -p .');
  const biomeFailure = runBiome();
  if (biomeFailure) problems.push(biomeFailure);
  run('tiles', 'pnpm --dir ../tiles test');
  run('vitest', 'node_modules/.bin/vitest run --maxWorkers=4');
  run('package-engine', 'node --test scripts/package-engine.test.mjs');
  run('biome output', 'node --test scripts/check-biome.test.mjs');
  run('smoke inventory', 'node --test scripts/smoke-check-inventory.test.mjs');
  run('smoke socket trace', 'node --test scripts/smoke-socket-trace.test.mjs');
}

if (problems.length) {
  console.log(problems.join('\n'));
  process.exit(1);
}
console.log(staticOnly ? 'ok static check' : 'ok check');
