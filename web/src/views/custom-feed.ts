import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { CustomFeed, Query, Row } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { customNotices } from './custom-feed-notices.ts';
import { mountFeed } from './feed.ts';
import type { FeedState } from './feed-state.ts';
import { copy } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export const CUSTOM_SINCE = 22;
type CustomFeedState = FeedState & {
  address?: string;
  customFeed?: CustomFeed;
  has?: NonNullable<Query['has']>[number];
};

function expressionOf(json: string): CustomFeed | undefined {
  try {
    const value: unknown = JSON.parse(json);
    if (Array.isArray(value) && typeof value[0] === 'string') return value as CustomFeed;
  } catch {
    return;
  }
}

export function mountCustomFeed(el: HTMLElement, env: ViewEnv): () => void {
  const state = loadViewState<CustomFeedState>(env.instance);
  env.menu(() => {
    const address = state.address ?? state.ref;
    return address ? [{ label: t('menu.copyLink'), run: () => void copy(env, address) }] : [];
  });
  const mount = (customFeed: CustomFeed): (() => void) => {
    const head = h('div', { class: 'custom-notices faint', role: 'status' });
    return mountFeed(el, env, 'custom', {
      state,
      head,
      local: { customFeed, ...(state.has ? { has: [state.has] } : {}) },
      status: (status) => {
        head.textContent = customNotices(status.customFeedNotices ?? []);
      },
    });
  };
  if (state.customFeed) return mount(state.customFeed);

  const { ref } = state;
  const status = h(
    'p',
    { class: 'empty', role: 'status' },
    t(ref ? 'feed.loading' : 'custom.missing'),
  );
  el.replaceChildren(status);
  if (!ref) return () => {};

  let lookup: Subscription | undefined;
  let dispose: (() => void) | undefined;
  const stop = (): void => {
    lookup?.close();
    lookup = undefined;
  };
  const look = (visible: boolean): void => {
    if (!visible) return stop();
    if (lookup || dispose) return;
    status.textContent = t('feed.loading');
    let rows: readonly Row[] = [];
    let read = false;
    let settled = false;
    const missing = (): void => {
      if (read && settled) status.textContent = t('custom.missing');
    };
    const draw = (): void => {
      read = true;
      const row = rows.find((row) => row.kind === 'note' && row.customFeed);
      const definition = row?.kind === 'note' && row.customFeed;
      if (!definition) return missing();
      const { title, address, json } = definition;
      // The Worker has already validated the signed definition. Use its JSON as the read query.
      const customFeed = expressionOf(json);
      if (!customFeed) return missing();
      stop();
      Object.assign(state, { title, address, customFeed });
      saveViewState(env.instance, state);
      dispose = mount(customFeed);
    };
    lookup = env.engine.open(
      { source: 'custom-feeds', ref, account: env.engine.me() || undefined },
      {
        rows(next) {
          rows = next;
          draw();
        },
        patch(ops) {
          rows = applyOps(rows, ops);
          draw();
        },
        state({ phase }) {
          settled = phase === 'done' || phase === 'failed';
          missing();
        },
      },
    );
    lookup.visible(true);
    lookup.window('top', 0, 1);
  };
  const off = env.visible.subscribe(look);
  look(env.visible.get());
  return () => {
    off();
    stop();
    dispose?.();
  };
}
