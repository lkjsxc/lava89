export const APPLET_MAX_BYTES = 2 * 1024 * 1024;
export const APPLET_JSON_BYTES = 128 * 1024;
export const APPLET_MEMORY_BYTES = 64 * 1024 * 1024;
export const APPLET_CALL_MS = 200;

export type WireObject = Record<string, unknown>;
export const asObject = (value: unknown): WireObject | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as WireObject)
    : undefined;

export type AppletError = 'invalid' | 'memory' | 'timeout';
export type Reply = { abi?: unknown; name?: unknown; view: WireObject; effects: unknown[] };
export type WorkerMessage =
  | { type: 'compiled' }
  | { type: 'reply'; reply: Reply }
  | { type: 'failed'; reason: AppletError };
export type HostMessage =
  | { type: 'load'; bytes: ArrayBuffer }
  | { type: 'run'; message: WireObject };

export function isWasm(bytes: Uint8Array): boolean {
  const header = [0, 97, 115, 109, 1, 0, 0, 0];
  return header.every((value, i) => bytes[i] === value);
}

/** Inspect the declared limit before instantiation, so start and handle cannot grow through it. */
export function memoryLimit(bytes: Uint8Array): boolean {
  let at = 8;
  const u32 = (end: number): number => {
    let value = 0;
    for (let shift = 0; shift <= 28; shift += 7) {
      const byte = at < end ? bytes[at++] : undefined;
      if (byte === undefined || (shift === 28 && byte > 15)) throw new Error('invalid LEB128');
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw new Error('invalid LEB128');
  };
  try {
    while (at < bytes.length) {
      const section = bytes[at++];
      const size = u32(bytes.length);
      const end = at + size;
      if (end > bytes.length) return false;
      if (section === 5) {
        // One memory, flags 1 = 32-bit, maximum present, unshared.
        if (u32(end) !== 1 || u32(end) !== 1) return false;
        const min = u32(end);
        const max = u32(end);
        return at === end && min <= max && max <= APPLET_MEMORY_BYTES / 65536;
      }
      at = end;
    }
  } catch {
    return false;
  }
  return false;
}
