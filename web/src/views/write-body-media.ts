// One upload path for the picture button, pasted images and dropped images. The insertion anchor follows edits
// made while an upload is in flight; a draft switch or disposed editor never receives its old upload.
import { t } from '../shared/i18n.ts';
import { able } from './can.ts';
import type { ViewEnv } from './registry.ts';
import { apply } from './write-format.ts';
import { picker, uploadPicture } from './write-media.ts';
import { insertBlock } from './write-text.ts';

export function createBodyMedia(
  env: ViewEnv,
  area: HTMLTextAreaElement,
  point: (x: number, y: number) => number,
  draftId: () => string,
  say: (text: string, tone?: string) => void,
  signal: AbortSignal,
) {
  type Batch = { id: string; files: File[]; start: number; end: number };
  const queue: Batch[] = [];
  let busy = false;
  let old = area.value;
  let oldId = draftId();
  // Track queued selections across the single changed range of each native input.
  const track = (): void => {
    if (!queue.length) return;
    const next = area.value;
    const id = draftId();
    if (oldId !== id) {
      old = next;
      oldId = id;
      return;
    }
    let a = 0;
    while (a < old.length && a < next.length && old[a] === next[a]) a++;
    let b = 0;
    while (
      b < old.length - a &&
      b < next.length - a &&
      old[old.length - 1 - b] === next[next.length - 1 - b]
    )
      b++;
    const move = (at: number): number =>
      at < a ? at : at >= old.length - b ? at + next.length - old.length : next.length - b;
    for (const batch of queue) {
      if (batch.id !== id) continue;
      batch.start = move(batch.start);
      batch.end = move(batch.end);
    }
    old = next;
  };
  area.addEventListener('input', track, { signal });
  const run = async (): Promise<void> => {
    busy = true;
    try {
      while (queue.length && !signal.aborted) {
        const batch = queue[0];
        if (!batch) break;
        if (batch.id === draftId()) {
          for (const file of batch.files) {
            const result = await uploadPicture(env, file, (text) => say(text));
            if (signal.aborted || draftId() !== batch.id) break;
            if (!('url' in result)) {
              say(t('write.uploadFailed', { reason: result.error }), 'bad');
              break;
            }
            const next = insertBlock(
              { value: area.value, start: batch.start, end: batch.end },
              `![](${result.url})`,
            );
            apply(area, next);
            batch.start = batch.end = next.start;
            say('');
          }
        }
        queue.shift();
      }
    } finally {
      busy = false;
      queue.length = 0;
    }
  };
  const take = (files: File[], start = area.selectionStart, end = area.selectionEnd): void => {
    if (signal.aborted || !files.length || !able(env)) return;
    if (!queue.length || oldId !== draftId()) {
      old = area.value;
      oldId = draftId();
    }
    queue.push({ id: oldId, files, start, end });
    if (!busy) void run();
  };
  const images = (data: DataTransfer | null): File[] =>
    Array.from(data?.files ?? []).filter((file) => file.type.startsWith('image/'));
  area.addEventListener(
    'paste',
    (e) => {
      const files = images(e.clipboardData);
      if (!files.length) return;
      e.preventDefault();
      take(files);
    },
    { signal },
  );
  area.addEventListener(
    'dragover',
    (e) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    },
    { signal },
  );
  area.addEventListener(
    'drop',
    (e) => {
      const files = images(e.dataTransfer);
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
      if (!files.length) return;
      const at = point(e.clientX, e.clientY);
      take(files, at, at);
    },
    { signal },
  );
  return picker((file) => take([file]));
}
