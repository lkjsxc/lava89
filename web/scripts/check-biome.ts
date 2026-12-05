import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { smokePath } from './smoke-output.ts';

function biomeExcerpt(output: string): string {
  // Biome's plain console reporter starts each diagnostic with an unindented
  // title and a divider. Its error messages start with the cross marker.
  const errors: string[] = [];
  const other: string[] = [];
  for (const block of output.split(/\n(?=\S[^\n]*━{3,}[^\n]*\n)/)) {
    (/^ {2}× /m.test(block) ? errors : other).push(block);
  }
  return [...errors, ...other].join('\n').trim().slice(0, 6000);
}

export function runBiome(): string | undefined {
  const output = smokePath('');
  mkdirSync(output, { recursive: true });
  const directory = mkdtempSync(join(output, 'check-biome-'));
  const log = join(directory, 'biome.log');
  const file = openSync(log, 'w');
  const result = spawnSync(
    'node_modules/.bin/biome',
    ['check', '.', '--colors=off', '--max-diagnostics=none'],
    { stdio: ['ignore', file, file] },
  );
  closeSync(file);
  if (result.status === 0) {
    rmSync(directory, { recursive: true });
    return;
  }
  const outputText = readFileSync(log, 'utf8');
  const excerpt =
    biomeExcerpt(outputText) || String(result.error ?? result.signal ?? result.status);
  return `biome failed:\nFull output: ${log}\n${excerpt}`;
}
