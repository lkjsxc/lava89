import { type Key, t } from '../shared/i18n.ts';
import type { MenuItem } from '../wm/menus.ts';
import type { OpenOpts, ViewEnv } from './registry.ts';

export function openEvent(env: ViewEnv, id: string, title?: string, opts?: OpenOpts): void {
  const target = title ? { id, title } : { id };
  if (opts) env.open('thread', target, opts);
  else env.open('thread', target);
}

export function openEventItem(env: ViewEnv, id: string, what: Key, title?: string): MenuItem {
  return { label: t('actx.open', { what: t(what) }), run: () => openEvent(env, id, title) };
}
