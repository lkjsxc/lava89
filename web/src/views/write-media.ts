// Pictures in the Write tab (docs/articles.md): the cover field and uploads for both the cover and the body. An
// upload goes to the reader's first media server, as the composer's does; the address comes back into the text.
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { failureText } from './can.ts';
import { coverBox } from './note-media.ts';
import type { ViewEnv } from './registry.ts';

/** Uploads one picture; resolves with its address, or a sentence saying why not. */
export async function uploadPicture(
  env: ViewEnv,
  file: File,
  progress: (text: string) => void,
): Promise<{ url: string } | { error: string }> {
  if (file.size > 20 * 1024 * 1024) return { error: t('error.too-large') };
  progress(t('write.uploading', { name: file.name }));
  const result = await env.engine.act({
    a: 'upload',
    as: env.engine.me(),
    name: file.name,
    mime: file.type || 'application/octet-stream',
    bytes: await file.arrayBuffer(),
  });
  if (result.ok && result.uploaded) return { url: result.uploaded.url };
  return {
    error:
      result.error?.code === 'not-found' && !result.error.message
        ? t('upload.noServer')
        : failureText(result.error ? { code: result.error.code } : undefined),
  };
}

/** A hidden file input that hands the chosen picture to `chosen`. */
export function picker(chosen: (file: File) => void): { el: HTMLInputElement; open(): void } {
  const el = h('input', { type: 'file', accept: 'image/*', hidden: true });
  el.addEventListener('change', () => {
    const file = el.files?.[0];
    el.value = '';
    if (file) chosen(file);
  });
  return { el, open: () => el.click() };
}

/** The cover: a quiet line to add one, or the picture at 2:1 with Change and Remove. */
export function createCoverField(
  env: ViewEnv,
  get: () => string,
  set: (url: string) => void,
  say: (text: string, tone?: string) => void,
) {
  const el = h('div', { class: 'wcover' });
  const files = picker((file) => {
    void uploadPicture(env, file, (text) => say(text)).then((r) => {
      if ('url' in r) {
        set(r.url);
        say('');
        draw();
      } else say(t('write.uploadFailed', { reason: r.error }), 'bad');
    });
  });
  let typing = false;
  const address = (): HTMLElement => {
    const field = h('input', {
      class: 'wfield waddr',
      type: 'url',
      inputmode: 'url',
      placeholder: 'https://',
      'aria-label': t('write.cover.address'),
      enterkeyhint: 'done',
    });
    const take = (): void => {
      const url = field.value.trim();
      typing = false;
      if (/^https?:\/\/\S+$/.test(url)) set(url);
      draw();
    };
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') e.preventDefault(), take();
      if (e.key === 'Escape') (typing = false), draw();
    });
    field.addEventListener('change', take);
    requestAnimationFrame(() => field.focus());
    return field;
  };
  const draw = (): void => {
    const url = get();
    const button = (label: string, run: () => void): HTMLElement =>
      h('button', { class: 'btn quiet', type: 'button', onclick: run }, label);
    if (url && !typing)
      replaceChildren(
        el,
        coverBox(url, env, '', t('write.cover.alt')),
        h(
          'div',
          { class: 'wcover-acts' },
          button(t('write.cover.change'), files.open),
          button(t('write.cover.remove'), () => (set(''), draw())),
        ),
        files.el,
      );
    else
      replaceChildren(
        el,
        h(
          'div',
          { class: 'wcover-add' },
          h('span', {}, t('write.cover')),
          button(t('write.cover.upload'), files.open),
          typing ? address() : button(t('write.cover.address'), () => ((typing = true), draw())),
        ),
        files.el,
      );
  };
  draw();
  return { el, draw };
}
