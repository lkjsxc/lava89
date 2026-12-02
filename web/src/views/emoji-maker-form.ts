// The Create part's fields and buttons, built once and kept, so a field being typed in keeps its focus.
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import type { createItems } from './emoji-maker-items.ts';
import type { createPreview } from './emoji-maker-preview.ts';
import { toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export type FormActions = {
  changed(): void;
  run(): void;
  reset(): void;
  askDelete(): void;
};
export function createMakerForm(
  env: ViewEnv,
  items: ReturnType<typeof createItems>,
  preview: ReturnType<typeof createPreview>,
  on: FormActions,
) {
  const title = h('input', {
    type: 'text',
    maxlength: 256,
    'data-f': 'title',
    placeholder: t('ecat.make.titleHint'),
    oninput: on.changed,
  });
  const about = h('textarea', {
    rows: 2,
    maxlength: 4096,
    'data-f': 'about',
    placeholder: t('ecat.make.aboutHint'),
    oninput: on.changed,
  });
  const keep = h('input', { type: 'checkbox', checked: true, 'data-f': 'keep' });
  const files = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  const heading = h('h3');
  const why = h('div', { class: 'emk-why' });
  const problem = h('div', { class: 'emk-problem muted', role: 'status' });
  const steps = h('div', { class: 'emk-steps' });
  const coverLine = h('div', { class: 'emk-cover muted' });
  const publish = h('button', {
    class: 'btn primary',
    type: 'button',
    'data-f': 'publish',
    onclick: on.run,
  });
  const discard = h(
    'button',
    { class: 'btn', type: 'button', 'data-f': 'discard', onclick: on.reset },
    t('ecat.make.discard'),
  );
  const remove = h(
    'button',
    {
      class: 'btn emk-delete',
      type: 'button',
      'data-f': 'delete',
      onclick: on.askDelete,
    },
    t('ecat.make.delete'),
  );
  const confirm = h('div', { class: 'emk-confirm' });
  const addFiles = h(
    'button',
    { class: 'btn', type: 'button', 'data-f': 'files', onclick: () => files.click() },
    t('ecat.make.addFiles'),
  );
  const addAddress = h(
    'button',
    { class: 'btn', type: 'button', 'data-f': 'address', onclick: () => items.addAddress() },
    t('ecat.make.addAddress'),
  );
  files.addEventListener('change', () => {
    const refused = items.addFiles([...(files.files ?? [])]);
    files.value = '';
    if (refused) toast(env.layer, t('ecat.make.refused', { n: refused }));
  });
  const keepRow = h('label', { class: 'emk-keep' }, keep, h('span', null, t('ecat.make.keep')));
  const form = h(
    'div',
    { class: 'emk-form' },
    heading,
    why,
    h('label', { class: 'emk-field' }, h('span', { class: 'muted' }, t('ecat.make.title')), title),
    h('label', { class: 'emk-field' }, h('span', { class: 'muted' }, t('ecat.make.about')), about),
    h(
      'div',
      { class: 'emk-field' },
      h(
        'div',
        { class: 'ecat-section-head' },
        h('h3', null, t('ecat.make.emoji')),
        h('span', { class: 'muted emk-count' }),
      ),
      h('p', { class: 'muted emk-hint' }, t('ecat.make.emojiHint')),
      items.el,
      h('div', { class: 'emk-adds' }, addFiles, addAddress, files),
      coverLine,
    ),
    keepRow,
    problem,
    h('div', { class: 'emk-actions' }, publish, discard, remove),
    confirm,
    steps,
  );
  const root = h('div', { class: 'emk' }, form, preview.el);
  return {
    title,
    about,
    keep,
    heading,
    why,
    problem,
    steps,
    coverLine,
    publish,
    remove,
    confirm,
    addFiles,
    keepRow,
    form,
    root,
  };
}

export const coverNodes = (drop: () => void): Node[] => [
  document.createTextNode(t('ecat.make.coverElse')),
  h('button', { class: 'lnk', type: 'button', onclick: drop }, t('ecat.make.coverDrop')),
];
export const confirmNodes = (title: string, yes: () => void, no: () => void): Node[] => [
  h('p', null, t('ecat.make.confirm', { title })),
  h(
    'button',
    { class: 'btn emk-delete', type: 'button', 'data-f': 'confirm', onclick: yes },
    t('ecat.make.deleteNow'),
  ),
  h('button', { class: 'btn', type: 'button', onclick: no }, t('ecat.make.keepSet')),
];
