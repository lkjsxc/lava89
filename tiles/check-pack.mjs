import { execFileSync } from 'node:child_process';

const [pack] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json'], { encoding: 'utf8' }));
for (const path of ['LICENSE', 'NOTICE']) {
  if (!pack.files.some((file) => file.path === path)) throw new Error(`Missing ${path} in package`);
}
