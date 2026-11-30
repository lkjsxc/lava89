// Pin each applet's linear-memory ceiling at link time. Return the compiler's actual artifact path.
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

type Artifact = { reason?: string; filenames?: string[] };

export function buildApplet(directory: string): string {
  const manifest = resolve(directory, 'Cargo.toml');
  const output = execFileSync(
    'cargo',
    [
      'rustc',
      '--manifest-path',
      manifest,
      '--lib',
      '--target',
      'wasm32-unknown-unknown',
      '--release',
      '--message-format=json-render-diagnostics',
      '--',
      '-C',
      'link-arg=--max-memory=67108864',
      '-C',
      'link-arg=--strip-all',
    ],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      env: {
        ...process.env,
        PATH: [join(homedir(), '.cargo', 'bin'), process.env.PATH].join(delimiter),
      },
    },
  );
  for (const line of output.trim().split('\n')) {
    const artifact = JSON.parse(line) as Artifact;
    const wasm = artifact.filenames?.find((path) => path.endsWith('.wasm'));
    if (artifact.reason === 'compiler-artifact' && wasm) return wasm;
  }
  throw new Error('Cargo did not produce an applet .wasm');
}

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? '')) {
  const [, , command, directory] = process.argv;
  if (command !== 'build' || !directory) throw new Error('Usage: pnpm applet build <directory>');
  console.log(buildApplet(directory));
}
