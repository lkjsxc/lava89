// The emoji of a set being made: one row each (picture, :shortcode:, image address, cover star, remove). Pictures
// from files go through the existing upload action with its progress and cancel; a row only ever publishes the
// uploaded or typed address, never the local preview. Rows are kept as nodes so typing never loses focus.
import type { Emoji } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { uploadImage } from './emoji-maker-upload.ts';
import { emojiPicture } from './emoji-preview.ts';
import type { ViewEnv } from './registry.ts';

export type Item = {
  readonly id: number;
  code: string;
  url: string;
  /** Object URL of the chosen file, for the preview only; revoked when the row goes. */
  local?: string;
  file?: File;
  busy?: AbortController;
  note?: string;
  failed?: boolean;
};
const CODE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_FILE = 20 * 1024 * 1024; // The upload action's own limit.
const PARALLEL = 3;
export const https = (url: string): boolean => /^https:\/\/\S+$/i.test(url.trim());
export const codeFromName = (name: string): string =>
  name
    .replace(/\.[^.]+$/, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'emoji';

export function createItems(env: ViewEnv, changed: () => void) {
  let items: Item[] = []; // At most 400: the set's own limit; more are refused with a line.
  let serial = 0;
  let cover: string | undefined;
  const nodes = new Map<number, HTMLElement>();
  const list = h('div', { class: 'emk-items', role: 'list' });
  const queue: Item[] = [];
  const unique = (code: string): string => {
    let next = code;
    for (let n = 2; items.some((i) => i.code === next); n++) next = `${code.slice(0, 60)}_${n}`;
    return next;
  };
  const free = (item: Item): void => {
    item.busy?.abort();
    item.busy = undefined;
    if (item.local) URL.revokeObjectURL(item.local);
    item.local = undefined;
  };
  const drop = (item: Item): void => {
    free(item);
    items = items.filter((i) => i !== item);
    nodes.get(item.id)?.remove();
    nodes.delete(item.id);
    if (cover && cover === item.url) cover = undefined;
    changed();
  };
  const upload = async (item: Item): Promise<void> => {
    const file = item.file;
    if (!file || !items.includes(item)) return;
    const run = (item.busy = new AbortController());
    item.failed = false;
    const done = await uploadImage(env, file, run.signal, (note) => {
      item.note = note;
      draw(item);
    });
    if (item.busy === run) item.busy = undefined;
    if (done && 'url' in done) [item.url, item.note, item.file] = [done.url, undefined, undefined];
    else if (done) [item.failed, item.note] = [true, done.error];
    draw(item);
    pump();
    changed();
  };
  const pump = (): void => {
    while (queue.length && items.filter((i) => i.busy).length < PARALLEL) {
      const next = queue.shift();
      if (next) void upload(next);
    }
  };
  function draw(item: Item): void {
    const node = nodes.get(item.id);
    if (!node) return;
    const pic = node.querySelector('.emk-pic');
    const src = item.local ?? (https(item.url) ? item.url : '');
    pic?.replaceWith(
      src
        ? emojiPicture(`:${item.code}:`, src, 'emk-pic')
        : h('span', { class: 'emk-pic emk-none', 'aria-hidden': 'true' }),
    );
    const code = node.querySelector<HTMLInputElement>('[data-f="code"]');
    const url = node.querySelector<HTMLInputElement>('[data-f="url"]');
    if (code && document.activeElement !== code) code.value = item.code;
    if (url && document.activeElement !== url) url.value = item.url;
    code?.classList.toggle('bad', !!item.code && !CODE.test(item.code));
    const star = node.querySelector<HTMLElement>('[data-f="cover"]');
    star?.setAttribute('aria-pressed', String(!!cover && cover === item.url));
    const note = node.querySelector<HTMLElement>('.emk-note');
    if (note) {
      note.hidden = !item.note;
      note.classList.toggle('error', !!item.failed);
      replaceChildren(
        note,
        item.note ?? '',
        item.busy
          ? h(
              'button',
              { class: 'lnk', type: 'button', onclick: () => cancel(item) },
              t('ecat.make.cancel'),
            )
          : item.failed && item.file
            ? h(
                'button',
                { class: 'lnk', type: 'button', onclick: () => (queue.push(item), pump()) },
                t('compose.retry'),
              )
            : null,
      );
    }
  }
  const cancel = (item: Item): void => {
    item.busy?.abort();
    item.busy = undefined;
    item.failed = true;
    item.note = t('ecat.make.cancelled');
    draw(item);
    changed();
  };
  const node = (item: Item): HTMLElement => {
    const code = h('input', {
      type: 'text',
      'data-f': 'code',
      value: item.code,
      maxlength: 64,
      autocomplete: 'off',
      autocapitalize: 'off',
      spellcheck: 'false',
      'aria-label': t('ecat.make.code'),
      placeholder: t('ecat.make.code'),
      oninput: (e: Event) => (
        (item.code = (e.target as HTMLInputElement).value.trim()), draw(item), changed()
      ),
    });
    const url = h('input', {
      type: 'url',
      'data-f': 'url',
      value: item.url,
      maxlength: 2048,
      placeholder: 'https://',
      'aria-label': t('emoji.image'),
      spellcheck: 'false',
      oninput: (e: Event) => {
        const was = item.url;
        item.url = (e.target as HTMLInputElement).value.trim();
        if (cover === was) cover = item.url;
        if (item.local) URL.revokeObjectURL(item.local);
        item.local = undefined;
        item.file = undefined;
        item.busy?.abort();
        item.busy = item.note = undefined;
        draw(item);
        changed();
      },
    });
    const el = h(
      'div',
      { class: 'emk-item', role: 'listitem' },
      h('span', { class: 'emk-pic' }),
      h(
        'label',
        { class: 'emk-code' },
        h('span', { class: 'muted' }, ':'),
        code,
        h('span', { class: 'muted' }, ':'),
      ),
      url,
      h(
        'button',
        {
          class: 'ecat-x emk-star',
          type: 'button',
          'data-f': 'cover',
          title: t('ecat.make.cover'),
          'aria-label': t('ecat.make.cover'),
          onclick: () => {
            cover = cover === item.url || !https(item.url) ? undefined : item.url;
            for (const i of items) draw(i);
            changed();
          },
        },
        '★',
      ),
      h(
        'button',
        {
          class: 'ecat-x',
          type: 'button',
          'data-f': 'drop',
          title: t('ecat.make.drop'),
          'aria-label': t('ecat.make.drop'),
          onclick: () => drop(item),
        },
        '×',
      ),
      h('div', { class: 'emk-note muted', role: 'status' }),
    );
    nodes.set(item.id, el);
    return el;
  };
  const add = (item: Omit<Item, 'id'>): Item | undefined => {
    if (items.length >= 400) return;
    const next = { ...item, id: ++serial };
    items.push(next);
    list.append(node(next));
    draw(next);
    return next;
  };
  const clear = (): void => {
    for (const item of items) free(item);
    queue.length = 0;
    items = [];
    nodes.clear();
    cover = undefined;
    replaceChildren(list);
  };
  return {
    el: list,
    items: () => items,
    cover: () => cover,
    /** Chosen files: each becomes a row named after its file, uploading in turn. Returns refused files' count. */
    addFiles(files: readonly File[]): number {
      let refused = 0;
      for (const file of files) {
        if (!file.type.startsWith('image/') || file.size > MAX_FILE) {
          refused++;
          continue;
        }
        const item = add({
          code: unique(codeFromName(file.name)),
          url: '',
          local: URL.createObjectURL(file),
          file,
        });
        if (item) queue.push(item);
        else refused++;
      }
      pump();
      changed();
      return refused;
    },
    addAddress(): void {
      const item = add({ code: unique('emoji'), url: '' });
      nodes
        .get(item?.id ?? -1)
        ?.querySelector<HTMLInputElement>('[data-f="url"]')
        ?.focus();
      changed();
    },
    load(emojis: readonly Pick<Emoji, 'code' | 'url'>[], image?: string | null): void {
      clear();
      for (const e of emojis) add({ code: e.code, url: e.url });
      cover = image ?? undefined;
    },
    clear,
    /** The first reason the rows cannot be published yet, or undefined. */
    problem(): Key | undefined {
      if (items.some((i) => i.busy || queue.includes(i))) return 'ecat.make.wait';
      if (items.some((i) => !CODE.test(i.code))) return 'ecat.make.badCode';
      if (new Set(items.map((i) => i.code)).size !== items.length) return 'ecat.make.dupCode';
      if (items.some((i) => !https(i.url))) return 'ecat.make.badUrl';
    },
    clearCover: (): void => ((cover = undefined), items.forEach(draw), changed()),
  };
}
