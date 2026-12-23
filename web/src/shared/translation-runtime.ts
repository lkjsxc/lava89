// This Source Code Form is subject to the Mozilla Public License, v. 2.0.
// See web/vendor/bergamot/SOURCE.md for the pinned Firefox source and license.
import type { ModelAsset } from './translation-models.ts';

type Released = { delete(): void };
type Vector<T> = Released & { push_back(value: T): void };
export type AlignedBytes = Released & { getByteArrayView(): Uint8Array };
type Options = { qualityScores: boolean; alignment: boolean; html: boolean };
type Translation = Released & { getTranslatedText(): string };
type Service = {
  translate(
    model: Released,
    input: Vector<string>,
    options: Vector<Options>,
  ): Released & { get(index: number): Translation };
};
type Runtime = {
  AlignedMemory: new (size: number, alignment: number) => AlignedBytes;
  AlignedMemoryList: new () => Vector<AlignedBytes>;
  TranslationModel: new (
    from: string,
    to: string,
    config: string,
    model: AlignedBytes,
    lex: AlignedBytes,
    vocab: Vector<AlignedBytes>,
    quality: null,
  ) => Released;
  VectorString: new () => Vector<string>;
  VectorResponseOptions: new () => Vector<Options>;
  BlockingService: new (options: { cacheSize: number }) => Service;
};

declare function loadBergamot(options: {
  INITIAL_MEMORY: number;
  wasmBinary: ArrayBuffer;
  print: () => void;
  printErr: () => void;
  onAbort: (reason: unknown) => void;
  onRuntimeInitialized: () => void;
}): Runtime;

const config = `
beam-size: 1
normalize: 1.0
word-penalty: 0
max-length-break: 128
mini-batch-words: 256
workspace: 32
max-length-factor: 2.0
skip-cost: true
cpu-threads: 0
quiet: true
quiet-translation: true
gemm-precision: int8shiftAlphaAll
alignment: soft
`;

export function openBergamot(wasmBinary: ArrayBuffer): Promise<Runtime> {
  return new Promise((resolve, reject) => {
    const runtime = loadBergamot({
      INITIAL_MEMORY: 40 * 1024 * 1024,
      wasmBinary,
      print: () => {},
      printErr: () => {},
      onAbort: reject,
      onRuntimeInitialized: () => queueMicrotask(() => resolve(runtime)),
    });
  });
}

export function alignModel(
  runtime: Runtime,
  role: ModelAsset['role'],
  bytes: ArrayBuffer,
): AlignedBytes {
  const memory = new runtime.AlignedMemory(bytes.byteLength, role === 'model' ? 256 : 64);
  memory.getByteArrayView().set(new Uint8Array(bytes));
  return memory;
}

/** One service for the whole operation: the runtime aborts on a second one. */
export const openService = (runtime: Runtime): Service =>
  new runtime.BlockingService({ cacheSize: 0 });

/** The answers to `texts`, in order. The parent terminates this one-operation Worker, releasing the whole WASM heap, even after an error. */
export function infer(
  runtime: Runtime,
  service: Service,
  from: string,
  to: string,
  texts: readonly string[],
  aligned: Map<ModelAsset['role'], AlignedBytes>,
): string[] {
  const modelBytes = aligned.get('model');
  const shortlist = aligned.get('lex');
  const source = aligned.get('vocab') ?? aligned.get('srcvocab');
  if (!modelBytes || !shortlist || !source) throw new Error('incomplete model');
  const vocab = new runtime.AlignedMemoryList();
  vocab.push_back(source);
  const target = aligned.get('trgvocab');
  if (target) vocab.push_back(target);
  const model = new runtime.TranslationModel(from, to, config, modelBytes, shortlist, vocab, null);
  const input = new runtime.VectorString();
  const options = new runtime.VectorResponseOptions();
  for (const text of texts) {
    input.push_back(text);
    options.push_back({ qualityScores: false, alignment: false, html: false });
  }
  const answers = service.translate(model, input, options);
  const words = texts.map((_, i) => answers.get(i).getTranslatedText());
  // A route's second model needs the room.
  for (const held of [model, vocab, ...aligned.values()]) held.delete();
  return words;
}
