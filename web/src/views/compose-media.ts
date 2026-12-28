// A failed attachment keeps its File for retry; buffers are freshly read before transfer. A picture shows from the
// moment it is chosen (from the file itself while it uploads); pressed, it opens full size in a media tab, like a
// picture in a note, with the draft's other pictures beside it (owner, 2026-11-26). Edit swaps in an edited copy;
// the editor reopens on the chosen file. Uploads leave out where a photo was taken (docs/media-uploads.md#location).
import type { ServerRow, Uploaded } from '../engine/protocol.ts';
import { hostOf } from '../shared/address.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { SERVER_CHOICES } from '../shared/media-servers.ts';
import { editMark, placeNote, readUpload } from './compose-media-edit.ts';
import { serverWords } from './compose-media-servers.ts';
import { draftPicture, withSize } from './compose-picture.ts';
import { uploadFailure } from './failure-words.ts';
import type { Edit } from './image-edit-geometry.ts';
import { openImageEditor } from './image-editor.ts';
import { watchList } from './lists.ts';
import type { ViewEnv } from './registry.ts';

export type AttachmentState = 'ready' | 'uploading' | 'failed';
type Item = {
  file: File;
  el: HTMLElement;
  busy: boolean;
  done?: Uploaded;
  removed?: boolean;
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
  let servers = [...SERVER_CHOICES];
  const words = serverWords();
  const pickers = new Set<HTMLSelectElement>(); // at most eight failed attachments
  let disposed = false;
  let off: (() => void) | undefined;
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
  const watchServers = (): void => {
    off ??= watchList(env, 'media-servers', (rows, loaded) => {
      const verdicts = rows.filter((r): r is ServerRow => r.kind === 'server');
      words.set(verdicts);
      for (const pick of pickers) for (const option of pick.options) words.draw(option);
      if (loaded) servers = verdicts.map((r) => r.url);
    });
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
    changed(false, true);
    void run(next);
  };
  const run = async (item: Item, server?: string): Promise<void> => {
    if (item.busy || item.removed || disposed) return;
    const abort = new AbortController();
    item.abort = abort;
    const account = env.engine.me();
    let target = server ?? servers[0] ?? t('upload.server');
    for (const pick of pickers) if (!pick.isConnected) pickers.delete(pick);
    const previous = item.el.querySelector('select');
    if (previous) pickers.delete(previous);
    item.busy = true;
    item.el.className = 'thumb';
    const bar = h('i');
    const status = h(
      'span',
      { class: 'muted', role: 'status' },
      t('upload.discovering', { server: hostOf(target) }),
    );
    const remove = h(
      'button',
      {
        class: 'x',
        title: t('compose.drop'),
        'aria-label': t('compose.drop'),
        onclick: () => {
          item.removed = true;
          item.abort?.abort();
          forget(item);
          items = items.filter((x) => x !== item);
          const picker = item.el.querySelector('select');
          if (picker) pickers.delete(picker);
          item.el.remove();
          changed(true);
        },
      },
      '×',
    );
    replaceChildren(
      item.el,
      item.local ? picture(item, item.local) : null,
      item.local ? editMark(item.original ?? item.file, () => void reedit(item)) : null,
      h('span', { class: 'clip' }, item.file.name),
      h('span', { class: 'prog' }, bar),
      status,
      remove,
    );
    changed();
    let reading = true;
    try {
      if (item.file.size > 20 * 1024 * 1024) {
        showFailure(t('upload.over'));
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
              server: hostOf(target),
            });
          },
        },
      );
      if (disposed || item.removed) return;
      if (!result.ok || !result.uploaded) {
        const reported = result.error?.message;
        if (reported?.startsWith('https://') && URL.canParse(reported)) target = reported;
        showFailure(uploadFailure(result.error));
      } else {
        item.done = withSize(result.uploaded, item.el);
        item.el.classList.add('done');
        status.textContent = hostOf(target);
        if (result.uploaded.type === 'image' && !item.local) {
          item.local = URL.createObjectURL(item.file);
          item.el.prepend(picture(item, item.local));
        }
      }
    } catch (error) {
      showFailure(
        t(
          error instanceof Error && error.message === 'upload-timeout'
            ? 'error.upload-timeout'
            : reading
              ? 'upload.readFailed'
              : 'upload.failedUnknown',
        ),
      );
    } finally {
      if (item.abort === abort) item.abort = undefined;
      item.busy = false;
      if (!disposed) changed();
    }
    function showFailure(reason: string): void {
      if (disposed || item.removed) return;
      item.el.classList.add('failed');
      status.className = 'error';
      status.textContent = target.startsWith('https://')
        ? t('upload.failed', { server: hostOf(target), reason })
        : reason;
      const pick = h(
        'select',
        { 'aria-label': t('upload.server') },
        ...servers.map((url) => h('option', { value: url }, words.label(url))),
      );
      pickers.add(pick);
      for (const option of pick.options) words.draw(option);
      if (target.startsWith('https://') && !servers.includes(target))
        pick.append(h('option', { value: target }, hostOf(target)));
      pick.value =
        servers.includes(target) || target.startsWith('https://') ? target : (servers[0] ?? '');
      item.el.append(
        pick,
        h(
          'button',
          { class: 'btn', onclick: () => void run(item, pick.value) },
          t('compose.retry'),
        ),
      );
      el.scrollLeft += item.el.getBoundingClientRect().left - el.getBoundingClientRect().left;
    }
  };
  return {
    el,
    add(files: Iterable<File>): void {
      watchServers();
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
        item.el.append(
          h(
            'button',
            {
              class: 'x',
              title: t('compose.drop'),
              'aria-label': t('compose.drop'),
              onclick: () => {
                item.removed = true;
                items = items.filter((i) => i !== item);
                item.el.remove();
                changed(true);
              },
            },
            '×',
          ),
        );
        items.push(item);
        el.append(item.el);
      }
      changed();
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
      pickers.clear();
      el.replaceChildren();
    },
    dispose(): void {
      disposed = true;
      for (const i of items) {
        i.abort?.abort();
        forget(i);
      }
      off?.();
      pickers.clear();
    },
  };
}
