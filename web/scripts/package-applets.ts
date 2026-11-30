import { createHash } from 'node:crypto';
import { APPLET_MAX_BYTES, memoryLimit } from '../src/applets/abi.ts';

const samples = new Set(['tag-board', 'daily-note', 'clock']);
const named = /^app-(tag-board|daily-note|clock)-([0-9a-f]{16})\.wasm$/;

export const isBuiltinApplet = (name: string): boolean => named.test(name);

export function assertPackageApplets(
  members: readonly { name: string }[],
  parents: Record<string, string[]>,
  bytes: (name: string) => Uint8Array | undefined,
): void {
  if (!members.length) return;
  const ids = new Set<string>();
  for (const { name } of members) {
    const match = named.exec(name);
    const id = match?.[1] ?? '';
    const file = bytes(name);
    if (
      !file ||
      !samples.has(id) ||
      ids.has(id) ||
      !parents[name]?.some((parent) => parent.endsWith('.js')) ||
      file.length > APPLET_MAX_BYTES ||
      createHash('sha256').update(file).digest('hex').slice(0, 16) !== match?.[2] ||
      !memoryLimit(file)
    )
      throw new Error(`invalid packaged applet ${name}`);
    const module = new WebAssembly.Module(new Uint8Array(file));
    const exports = new Map(
      WebAssembly.Module.exports(module).map((entry) => [entry.name, entry.kind]),
    );
    if (
      WebAssembly.Module.imports(module).length ||
      exports.size !== 3 ||
      exports.get('memory') !== 'memory' ||
      exports.get('alloc') !== 'function' ||
      exports.get('handle') !== 'function'
    )
      throw new Error(`invalid packaged applet ABI ${name}`);
    ids.add(id);
  }
  if (ids.size !== samples.size) throw new Error('missing built-in applet');
}
