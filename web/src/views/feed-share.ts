import { append, h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { type TabLinkState, tabShareLink } from '../shared/tab-link.ts';
import { loadViewState } from '../shared/view-state.ts';
import type { MenuItem } from '../wm/menus.ts';
import type { FeedState } from './feed-state.ts';
import { copy } from './parts.ts';
import type { ViewDef, ViewEnv } from './registry.ts';

/** What every part of a view adds to its tile's menu now. */
export const menuItems = (
  parts?: ReadonlyMap<string, () => readonly MenuItem[]>,
): readonly MenuItem[] => [...(parts?.values() ?? [])].flatMap((items) => items());

export function shareMenu(
  env: Pick<ViewEnv, 'engine' | 'layer'>,
  def: ViewDef | undefined,
  instance: string,
  existing: readonly MenuItem[],
): readonly MenuItem[] {
  if (!def || def.share === 'unsupported') return existing;
  // Remote napplets supply a verified reference via their own menu; bundled ones use a stable ID.
  const link = tabShareLink(def.id, loadViewState<TabLinkState>(instance), env.engine.me());
  if (!link) return existing;
  return [
    {
      label: t(def.id === 'home' ? 'menu.copyMyHomeLink' : 'menu.copyLink'),
      run: () => void copy(env, link),
    },
    ...existing.filter((item) => def.share !== 'native' || item.label !== t('menu.copyLink')),
  ];
}

export function createFeedFrame(el: HTMLElement) {
  const list = h('div', { class: 'list', 'data-feed-rows': '' });
  const status = h('div', { class: 'fstate muted' });
  const barSlot = h('div', { class: 'fslot' });
  const tail = h('div', { class: 'ftail' });
  const content = h('div', { class: 'feed-content' });
  const pin = h('div', { class: 'fpin' });
  return {
    translate(px: number) {
      content.style.setProperty('translate', px ? `0 ${px}px` : '');
      pin.style.top = px ? `${-px}px` : '';
    },
    list,
    status,
    barSlot,
    tail,
    mount(
      state: FeedState,
      head: HTMLElement | undefined,
      fresh: HTMLElement,
      drafts?: HTMLElement,
    ): void {
      pin.append(fresh);
      const notice = state.unsupportedFilters
        ? h('div', { class: 'custom-notices faint', role: 'status' }, t('filter.linkUnsupported'))
        : undefined;
      append(content, [head, barSlot, notice, pin, drafts, list]);
      el.classList.add('feed');
      el.replaceChildren(content, status, tail);
    },
  };
}
