// Inspect only bytes from the exact validated tar. Never reopen mutable dist files.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertProductionEngine } from '../../scripts/engine-production.ts';
import { assertPackageApplets, isBuiltinApplet } from './package-applets.ts';

type Member = { name: string; offset: number; size: number };
type Checked = { members: Member[]; parents: Record<string, string[]> };

export function assertPackageEngine(raw: Uint8Array): void {
  const checked = JSON.parse(
    execFileSync(
      'python3',
      ['-I', fileURLToPath(new URL('./package-check.py', import.meta.url)), '--members'],
      {
        input: raw,
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'inherit'],
      },
    ),
  ) as Checked;
  if (!Array.isArray(checked.members) || checked.members.length > 4096) {
    throw new Error('invalid validated archive member count');
  }
  const members = new Map<string, Member>();
  for (const member of checked.members) {
    if (
      typeof member.name !== 'string' ||
      members.has(member.name) ||
      !Number.isSafeInteger(member.offset) ||
      !Number.isSafeInteger(member.size) ||
      member.offset < 0 ||
      member.size <= 0 ||
      member.offset + member.size > raw.byteLength
    )
      throw new Error('invalid validated archive member range');
    members.set(member.name, member);
  }
  // Require the engine's one reachable binding pair, and validate the applet ABI of
  // each asset that claims to be a built-in applet.
  const binaries = checked.members.filter((member) => member.name.toLowerCase().endsWith('.wasm'));
  const applets = binaries.filter((member) => isBuiltinApplet(member.name));
  const engine = binaries.filter((member) => !isBuiltinApplet(member.name));
  const wasm = engine[0];
  if (engine.length !== 1 || !wasm)
    throw new Error('production package requires exactly one engine WASM');
  const parents = checked.parents[wasm.name]?.filter((name) => name.endsWith('.js')) ?? [];
  const binding = parents.length === 1 ? members.get(parents[0] ?? '') : undefined;
  if (!binding) throw new Error('production package requires one reachable engine binding pair');
  const bytes = (member: Member) => raw.subarray(member.offset, member.offset + member.size);
  assertPackageApplets(applets, checked.parents, (name) => {
    const member = members.get(name);
    return member && bytes(member);
  });
  assertProductionEngine(
    bytes(wasm),
    new TextDecoder('utf-8', { fatal: true }).decode(bytes(binding)),
  );
}
