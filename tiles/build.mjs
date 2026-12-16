import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import workspace from './package.json' with { type: 'json' };

// Keep the workspace on live sources. Only dist/ is the public npm package.
rmSync('dist', { recursive: true, force: true });
execFileSync('tsc', ['-p', 'tsconfig.build.json'], { stdio: 'inherit' });
for (const file of ['LICENSE', 'NOTICE', 'README.md']) copyFileSync(file, `dist/${file}`);

const { name, version, description, license, author, type, sideEffects } = workspace;
const manifest = {
  name, version, description, license, author, type, sideEffects,
  repository: { type: 'git', url: 'git+https://github.com/lkjsxc/lava89.git', directory: 'tiles' },
  homepage: 'https://github.com/lkjsxc/lava89/tree/main/tiles#readme',
  bugs: { url: 'https://github.com/lkjsxc/lava89/issues' },
  types: './index.d.ts',
  exports: {
    '.': { types: './index.d.ts', import: './index.js' },
    './presentation': { types: './layout-presentation.d.ts', import: './layout-presentation.js' },
  },
  files: ['*.js', '*.d.ts', 'LICENSE', 'NOTICE', 'README.md'],
  publishConfig: { access: 'public' },
};
writeFileSync('dist/package.json', JSON.stringify(manifest, null, 2) + '\n');

// npm records mode bits. Produce the same tarball under different checkout umasks.
for (const file of readdirSync('dist')) chmodSync(`dist/${file}`, 0o644);
