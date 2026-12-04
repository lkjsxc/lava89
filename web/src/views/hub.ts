import { type Child, h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';

export function hubTab(id: string, label: Key, choose: () => void): HTMLButtonElement {
  return h(
    'button',
    { class: 'pkind', type: 'button', role: 'tab', 'data-section': id, onclick: choose },
    t(label),
  );
}

export const hubHeader = (label: Key, tabs: readonly Node[], ...actions: Child[]): HTMLElement =>
  h(
    'div',
    { class: 'hub-header' },
    h('div', { class: 'hub-tabs', role: 'tablist', 'aria-label': t(label) }, tabs),
    h('div', { class: 'hub-actions' }, actions),
  );

export function hubSection(
  title: Key,
  rows: readonly Node[],
  status: Node | null,
  more?: () => void,
): HTMLElement {
  return h(
    'section',
    { class: 'hub-section' },
    h(
      'div',
      { class: 'hub-section-head' },
      h('h3', null, t(title)),
      more
        ? h('button', { class: 'lnk', type: 'button', onclick: more }, t('napplets.seeAll'))
        : null,
    ),
    rows.length ? h('div', { class: 'list hub-rows' }, rows) : status,
  );
}
