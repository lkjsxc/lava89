// A failed attachment keeps its File for retry; buffers are freshly read before transfer. A picture shows from the
// moment it is chosen (from the file itself while it uploads); pressed, it opens full size in a media tab, like a
// picture in a note, with the draft's other pictures beside it (owner, 2026-11-26). Edit swaps in an edited copy;
// the editor reopens on the chosen file. Uploads leave out where a photo was taken (docs/media-uploads.md#location).
import type { Uploaded } from '../engine/protocol.ts';
import { hostOf } from '../shared/address.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { editMark, placeNote, readUpload } from './compose-media-edit.ts';
import { createFailures, engineFail, type UploadFail } from './compose-media-failures.ts';
import { createServerChoice } from './compose-media-servers.ts';
import { draftPicture, withSize } from './compose-picture.ts';
import type { Edit } from './image-edit-geometry.ts';
import { openImageEditor } from './image-editor.ts';
import type { ViewEnv } from './registry.ts';

export type AttachmentState = 'ready' | 'uploading' | 'failed';
type Item = {
  file: File;
  el: HTMLElement;
  busy: boolean;
  done?: Uploaded;
  removed?: boolean;
  /** Why the last attempt ended; gone as soon as another starts. */
  fail?: UploadFail;
  abort?: AbortController;
  /** The chosen picture's own address on this device; let go when the item goes. */
  local?: string;
  /** For an edited copy: the file as chosen, and the edit that made the copy from it. */
  original?: File;
  edit?: Edit;
};
export function createAttachments(
  env: ViewEnv,
  /** `edited`: the reader opened the editor or its copy replaced a picture, which edits the draft. */
  changed: (removed?: boolean, edited?: boolean) => void,
  el: HTMLElement = h('div', { class: 'thumbs' }),
) {
  const limit = h('div', { class: 'error', role: 'status' });
  let items: Item[] = []; // at most eight files in this draft, each at most 20 MiB
  const servers = createServerChoice(env);
  let disposed = false;
  const source = (i: Item): string | undefined =>
    i.done ? (i.done.type === 'image' ? i.done.url : undefined) : i.local;
  const forget = (i: Item): void => {
    if (i.local) URL.revokeObjectURL(i.local);
    i.local = undefined;
  };
  const picture = (item: Item, src: string): HTMLElement =>
    draftPicture(env, src, item.done?.alt, () => {
      const shown = items.filter((i) => source(i));
      return { urls: shown.map((i) => source(i) ?? ''), index: shown.indexOf(item) };
    });
  const remove = (item: Item): void => {
    item.removed = true;
    item.abort?.abort();
    forget(item);
    items = items.filter((x) => x !== item);
    item.el.remove();
    settle(true);
  };
  const dropButton = (item: Item): HTMLElement =>
    h(
      'button',
      {
        class: 'x',
        title: t('compose.drop'),
        'aria-label': t('compose.drop'),
        onclick: () => remove(item),
      },
      '×',
    );
  const failures = createFailures<Item>(servers, (item, to) => void run(item, to), remove);
  const settle = (removed?: boolean, edited?: boolean): void => {
    failures.draw(items);
    changed(removed, edited);
  };
  const reedit = async (item: Item): Promise<void> => {
    const chosen = item.original ?? item.file;
    changed(false, true);
    const result = await openImageEditor(chosen, item.edit);
    if (!result || item.removed || disposed || result.file === item.file) return;
    const { file, edit } = result;
    const local = URL.createObjectURL(file);
    const next: Item = { file, edit, local, original: edit && chosen, el: h('div'), busy: false };
    item.removed = true;
    item.abort?.abort();
    forget(item);
    item.el.replaceWith(next.el);
    items = items.map((i) => (i === item ? next : i));
    settle(false, true);
    void run(next);
  };
  const run = async (item: Item, server?: string): Promise<void> => {
    if (item.busy || item.removed || disposed) return;
    const abort = new AbortController();
    item.abort = abort;
    const account = env.engine.me();
    let target = server;
    item.fail = undefined;
    item.busy = true;
    item.el.className = 'thumb';
    const bar = h('i');
    const status = h(
      'span',
      { class: 'muted', role: 'status' },
      target ? t('upload.discovering', { server: hostOf(target) }) : t('upload.waiting'),
    );
    replaceChildren(
      item.el,
      item.local ? picture(item, item.local) : null,
      item.local ? editMark(item.original ?? item.file, () => void reedit(item)) : null,
      h('span', { class: 'clip' }, item.file.name),
      h('span', { class: 'prog' }, bar),
      status,
      dropButton(item),
    );
    settle();
    let reading = true;
    try {
      if (item.file.size > 20 * 1024 * 1024) {
        showFailure({ reason: t('upload.over'), help: 'never' });
        return;
      }
      const read = await readUpload(item.file);
      if (disposed || item.removed) return;
      reading = false;
      if (read.removed) status.after(placeNote());
      const result = await env.engine.act(
        {
          a: 'upload',
          as: account,
          server,
          name: item.file.name,
          mime: item.file.type || 'application/octet-stream',
          bytes: read.bytes,
        },
        {
          uploadSignal: abort.signal,
          progress(sent, total, detail) {
            if (disposed || item.removed) return;
            target = detail?.server ?? target;
            bar.style.width = `${Math.round((sent / Math.max(total, 1)) * 100)}%`;
            status.textContent = t(`upload.${detail?.phase ?? 'uploading'}` as Key, {
              server: target ? hostOf(target) : '',
            });
          },
        },
      );
      if (disposed || item.removed) return;
      if (!result.ok || !result.uploaded) {
        showFailure(engineFail(result.error, target));
      } else {
        item.done = withSize(result.uploaded, item.el);
        item.el.classList.add('done');
        status.textContent = hostOf(target ?? result.uploaded.url);
        if (result.uploaded.type === 'image' && !item.local) {
          item.local = URL.createObjectURL(item.file);
          item.el.prepend(picture(item, item.local));
        }
      }
    } catch (error) {
      showFailure(
        error instanceof Error && error.message === 'upload-timeout'
          ? engineFail({ code: 'upload-timeout' }, target)
          : { reason: t(reading ? 'upload.readFailed' : 'upload.failedUnknown'), help: 'again' },
      );
    } finally {
      if (item.abort === abort) item.abort = undefined;
      item.busy = false;
      if (!disposed) settle();
    }
    function showFailure(fail: UploadFail): void {
      if (disposed || item.removed) return;
      item.fail = fail;
      item.el.classList.add('failed');
      status.className = 'error';
      status.textContent = t('upload.notDone');
      el.scrollLeft += item.el.getBoundingClientRect().left - el.getBoundingClientRect().left;
    }
  };
  return {
    el,
    failures: failures.el,
    add(files: Iterable<File>): void {
      servers.watch();
      for (const file of files) {
        if (items.length >= 8) {
          limit.textContent = t('upload.limit');
          el.append(limit);
          break;
        }
        limit.remove();
        const item: Item = { file, el: h('div', { class: 'thumb' }), busy: false };
        if (file.type.startsWith('image/')) item.local = URL.createObjectURL(file);
        items.push(item);
        el.append(item.el);
        void run(item);
      }
      el.scrollLeft = el.scrollWidth; // one row: the file just added is the one to see
    },
    restore(media: readonly Uploaded[]): void {
      this.clear();
      for (const done of media.slice(0, 8)) {
        const item: Item = {
          file: new File([], done.url),
          done,
          busy: false,
          el: h('div', { class: 'thumb done' }),
        };
        if (done.type === 'image') item.el.append(picture(item, done.url));
        item.el.append(h('span', { class: 'clip' }, done.url));
        item.el.append(dropButton(item));
        items.push(item);
        el.append(item.el);
      }
      settle();
    },
    count: (): number => items.length,
    status: (): AttachmentState => {
      if (items.some((i) => !i.done && !i.busy)) return 'failed';
      return items.some((i) => i.busy) ? 'uploading' : 'ready';
    },
    media: (): Uploaded[] => items.flatMap((i) => (i.done ? [i.done] : [])),
    clear(): void {
      for (const i of items) {
        i.removed = true;
        i.abort?.abort();
        forget(i);
      }
      items = [];
      el.replaceChildren();
      failures.draw(items);
    },
    dispose(): void {
      disposed = true;
      for (const i of items) {
        i.abort?.abort();
        forget(i);
      }
      servers.dispose();
    },
  };
}
