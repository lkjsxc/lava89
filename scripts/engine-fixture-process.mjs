// Frozen-package debugging can run already-built fixture helpers without Cargo.
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
export function fixtureProcess(name, options, args = []) {
  if (!['engine-fixtures', 'engine-bunker'].includes(name)) throw new Error('Unknown fixture');
  return process.env.LAVA89_PREBUILT_FIXTURES === '1'
    ? spawn(resolve(process.env.CARGO_TARGET_DIR ?? 'target', 'debug/examples', name), args, options)
    : spawn('cargo', ['run', '-q', '-p', 'lava89-core', '--example', name, '--', ...args], options);
}
