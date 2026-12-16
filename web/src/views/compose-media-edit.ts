// Edit on a chosen picture in a draft (docs/design.md#writing-and-acting): a small mark over the picture that opens
// the editor. It shows only for a still picture the editor can give back whole, and never holds up the upload.
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { type Cleaned, withoutLocation } from '../shared/image-location.ts';
import { editable } from './image-edit-render.ts';

/** The Edit mark for `file`; it appears once the file is known to be a still picture. */
export function editMark(file: File, open: () => void): HTMLButtonElement {
  const mark = h(
    'button',
    {
      class: 'ed',
      type: 'button',
      hidden: true,
      title: t('imgedit.openLabel', { name: file.name }),
      'aria-label': t('imgedit.openLabel', { name: file.name }),
      onclick: open,
    },
    t('imgedit.open'),
  );
  void editable(file).then((yes) => {
    mark.hidden = !yes;
  });
  return mark;
}

/** The quiet line saying the photo's place was left out of its upload. */
export const placeNote = (): HTMLElement =>
  h('span', { class: 'place', title: t('upload.placeLeftHint') }, t('upload.placeLeft'));

const READ_MS = 10_000;

/** The bytes an upload sends: a fresh read of the file, without the place it was taken. */
export async function readUpload(file: File): Promise<Cleaned> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bytes = await Promise.race([
    file.arrayBuffer(),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('upload-timeout')), READ_MS);
    }),
  ]).finally(() => clearTimeout(timer));
  return withoutLocation(bytes);
}
