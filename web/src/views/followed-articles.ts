// The articles of the people the reader follows (docs/articles.md): one engine subscription, `home` with show
// 'articles', drawn as the cards every list uses. The window grows by a page as the reader nears the end of what is
// drawn, the way other feeds page (feed-paging.ts); nothing is filtered or bounded here.
import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { Row } from '../engine/protocol.ts';
import { createRowList } from './feed-draw.ts';
import { createFeedPaging, LIMIT, PAGE } from './feed-paging.ts';
import type { ViewEnv } from './registry.ts';

export type FollowedArticles = {
  /** Opens the subscription for the active account (none while signed out) and draws. */
  open(): void;
  /** Whether the engine has answered and nothing is drawn. */
  empty(): boolean;
  dispose(): void;
};

export function createFollowedArticles(
  el: HTMLElement,
  list: HTMLElement,
  env: ViewEnv,
  changed: () => void,
): FollowedArticles {
  const rowList = createRowList(list, env, false);
  let rows: readonly Row[] = [];
  let count = PAGE;
  let bottom = false;
  let loaded = false;
  let waiting = false;
  let sub: Subscription | undefined;
  let as = '';
  const notes = (): Row[] => rows.filter((r) => r.kind === 'note' && r.article);
  const draw = (): void => (rowList.draw(notes()), changed());
  const follow = (): void => {
    if (!sub || waiting || !list.isConnected || !env.visible.get()) return;
    const last = rows.at(-1)?.key;
    const ask = paging.next({ first: rows[0]?.key, last, count: rows.length }, true, bottom, false);
    if (ask !== 'older' || count >= LIMIT) return;
    waiting = true;
    count = Math.min(LIMIT, count + PAGE);
    sub.window('top', 0, count);
  };
  const paging = createFeedPaging(el, follow, () => {});
  const open = (): void => {
    const me = env.engine.me();
    if (sub && me === as) return;
    sub?.close();
    sub = undefined;
    as = me;
    rows = [];
    count = PAGE;
    bottom = loaded = waiting = false;
    paging.reset();
    if (me) {
      sub = env.engine.open(
        { source: 'home', account: me, show: 'articles' },
        {
          rows: (next, _top, atBottom) => {
            rows = next;
            bottom = atBottom;
            waiting = false;
            draw();
            paging.schedule();
          },
          patch: (ops) => ((rows = applyOps(rows, ops)), draw()),
          state: (s) => ((loaded = s.phase === 'done' || s.phase === 'live'), changed()),
        },
      );
      sub.window('top', 0, count);
      sub.visible(env.visible.get());
    }
    draw();
  };
  const off = env.visible.subscribe((on) => {
    sub?.visible(on);
    if (on) paging.schedule();
  });
  return {
    open,
    empty: () => loaded && !notes().length,
    dispose() {
      off();
      paging.dispose();
      sub?.close();
      rowList.dispose();
    },
  };
}
