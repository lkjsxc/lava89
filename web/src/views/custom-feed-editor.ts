import type { CustomFeed } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { createCustomControls, field } from './custom-feed-controls.ts';
import { fromForm, type Has, isFeed, toForm } from './custom-feed-form.ts';
import type { ViewEnv } from './registry.ts';

export function createCustomEditor(o: {
  env: ViewEnv;
  title: string;
  feed: CustomFeed;
  has?: Has;
  editing: boolean;
  actions: readonly HTMLElement[];
  titleChanged(title: string): void;
  preview(feed: CustomFeed, has?: Has): void;
}): { el: HTMLElement; valid(): boolean; dispose(): void } {
  let feed = o.feed;
  let has = o.has;
  let controls: ReturnType<typeof createCustomControls> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let redrawPending = false;
  const slot = h('div');
  const error = h('div', { class: 'muted', role: 'status' });
  const editor = h('textarea', { rows: 5, spellcheck: false }, JSON.stringify(feed, null, 2));
  const name = h('input', {
    type: 'text',
    value: o.title,
    maxlength: 100,
    size: 12,
    oninput: () => o.titleChanged(name.value),
  });
  const draw = (): void => {
    redrawPending = slot.contains(document.activeElement);
    if (redrawPending) return;
    controls?.dispose();
    const form = toForm(feed);
    controls = form
      ? createCustomControls(o.env, form, has, (next) => {
          feed = fromForm(form);
          has = next;
          editor.value = JSON.stringify(feed, null, 2);
          editor.setCustomValidity('');
          error.textContent = '';
          o.preview(feed, has);
        })
      : undefined;
    slot.replaceChildren(controls?.el ?? h('p', { class: 'muted' }, t('custom.jsonDefined')));
  };
  slot.addEventListener('focusout', () => {
    if (redrawPending) timer = setTimeout(draw, 0);
  });
  editor.addEventListener('input', () => {
    clearTimeout(timer);
    try {
      const parsed: unknown = JSON.parse(editor.value);
      if (!isFeed(parsed)) throw new Error();
      editor.setCustomValidity('');
      error.textContent = '';
      feed = parsed;
      o.preview(feed, has);
      timer = setTimeout(draw, 180);
    } catch {
      editor.setCustomValidity(t('custom.jsonError'));
      error.textContent = t('custom.jsonError');
    }
  });
  const advanced = h(
    'details',
    null,
    h('summary', null, t('custom.advanced')),
    field('custom.json', editor),
    error,
  );
  draw();
  const el = h(
    'form',
    {
      class: 'custom-editor',
      onsubmit: (event) => event.preventDefault(),
    },
    h(
      'div',
      { class: 'custom-heading' },
      h('strong', null, t(o.editing ? 'custom.edit' : 'custom.make')),
      h('span', { class: 'faint' }, t('custom.experimental')),
    ),
    field('custom.name', name),
    slot,
    advanced,
    h('div', { class: 'custom-actions' }, o.actions),
  );
  return {
    el,
    valid() {
      if (!name.value.trim()) {
        name.setCustomValidity(t('custom.nameRequired'));
        name.reportValidity();
        name.setCustomValidity('');
        return false;
      }
      if (editor.validity.valid) return el.reportValidity();
      advanced.open = true;
      return editor.reportValidity();
    },
    dispose() {
      clearTimeout(timer);
      controls?.dispose();
    },
  };
}
