import {
  APPLET_CALL_MS,
  APPLET_JSON_BYTES,
  APPLET_MAX_BYTES,
  APPLET_MEMORY_BYTES,
  type AppletError,
  asObject,
  type HostMessage,
  isWasm,
  memoryLimit,
  type WireObject,
  type WorkerMessage,
} from './abi.ts';

type Wasm = {
  memory: WebAssembly.Memory;
  alloc: (len: number) => number;
  handle: (ptr: number, len: number) => bigint;
};
const worker = self as unknown as {
  onmessage: ((event: MessageEvent<HostMessage>) => void) | null;
  postMessage(message: WorkerMessage): void;
};
let module: WebAssembly.Module | undefined;
let wasm: Wasm | undefined;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const fail = (reason: AppletError): void => worker.postMessage({ type: 'failed', reason });

async function load(buffer: ArrayBuffer): Promise<void> {
  const bytes = new Uint8Array(buffer);
  if (bytes.length > APPLET_MAX_BYTES || !isWasm(bytes)) return fail('invalid');
  // Compile before checking the memory declaration to distinguish malformed modules.
  const compiled = await WebAssembly.compile(buffer);
  if (WebAssembly.Module.imports(compiled).length) return fail('invalid');
  if (!memoryLimit(bytes)) return fail('memory');
  module = compiled;
  worker.postMessage({ type: 'compiled' });
}

function instantiate(): Wasm {
  if (!module) throw new Error('module missing');
  const { memory, alloc, handle } = new WebAssembly.Instance(module).exports;
  if (
    !(memory instanceof WebAssembly.Memory) ||
    typeof alloc !== 'function' ||
    typeof handle !== 'function'
  )
    throw new Error('ABI exports');
  return { memory, alloc: alloc as Wasm['alloc'], handle: handle as Wasm['handle'] };
}

function run(message: WireObject): void {
  const started = performance.now();
  wasm ??= instantiate();
  const { memory, alloc, handle } = wasm;
  const input = encoder.encode(JSON.stringify(message));
  if (input.length > APPLET_JSON_BYTES) return fail('invalid');
  const ptr = alloc(input.length) >>> 0;
  new Uint8Array(memory.buffer, ptr, input.length).set(input);
  const packed = BigInt.asUintN(64, handle(ptr, input.length));
  if (performance.now() - started > APPLET_CALL_MS) return fail('timeout');
  if (memory.buffer.byteLength > APPLET_MEMORY_BYTES) return fail('memory');
  const length = Number(packed & 0xffffffffn);
  if (length === 0 || length > APPLET_JSON_BYTES) return fail('invalid');
  const bytes = new Uint8Array(memory.buffer, Number(packed >> 32n), length);
  const parsed = asObject(JSON.parse(decoder.decode(bytes)));
  const view = asObject(parsed?.view);
  if (!parsed || !view || !Array.isArray(parsed.effects) || parsed.effects.length > 8)
    return fail('invalid');
  const { abi, name, effects } = parsed;
  worker.postMessage({ type: 'reply', reply: { abi, name, view, effects } });
}

worker.onmessage = ({ data }) => {
  if (data.type === 'load') {
    void load(data.bytes).catch(() => fail('invalid'));
  } else {
    try {
      run(data.message);
    } catch {
      fail('invalid');
    }
  }
};
