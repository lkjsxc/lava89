import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { tabShareLink } from '../shared/tab-link.ts';
import type { MenuItem } from '../wm/menus.ts';
import type { FeedState } from './feed-state.ts';
import { copy } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export function shareItems(env: ViewEnv, kind: string, state: FeedState): MenuItem[] {
  const link = tabShareLink(kind, state, env.engine.me());
  if (!link) return [];
  return [
    {
      label: t(kind === 'home' ? 'menu.copyMyHomeLink' : 'menu.copyLink'),
      run: () => void copy(env, link),
    },
  ];
}
export function shareNotice(env: ViewEnv, kind: string, state: FeedState): HTMLElement | undefined {
  if (kind !== 'custom' && kind !== 'relay') env.menu?.(() => shareItems(env, kind, state));
  return state.unsupportedFilters
    ? h('div', { class: 'custom-notices faint', role: 'status' }, t('filter.linkUnsupported'))
    : undefined;
}

export function shareContent(
  env: ViewEnv,
  kind: string,
  state: FeedState,
  head: HTMLElement | undefined,
  bar: HTMLElement,
  ...body: (HTMLElement | undefined)[]
): HTMLElement {
  return h('div', { class: 'feed-content' }, [head, bar, shareNotice(env, kind, state), ...body]);
}
