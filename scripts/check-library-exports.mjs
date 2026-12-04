import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const dir = process.argv[2];
const names = WebAssembly.Module.exports(new WebAssembly.Module(readFileSync(join(dir, 'lava89_engine_bg.wasm')))).map(x => x.name);
assert(names.includes('start_library'));
assert(!names.some(n => /^(start|start_shared|start_port_host|benchmark)$|^workerhandle_|^sharedworkerhandle_/.test(n)));
console.log('ok library-only-engine-exports');
