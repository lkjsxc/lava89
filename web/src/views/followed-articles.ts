import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { NoteRow, Query, Row } from '../engine/protocol.ts';
import { createRowList } from './feed-draw.ts';
import { createFeedPaging, LIMIT, PAGE } from './feed-paging.ts';
import type { ViewEnv } from './registry.ts';

export type FollowedArticles = {
  open(query?: Query): void;
  rows(): readonly NoteRow[];
  /** Whether the engine has answered and nothing is drawn. */
  empty(): boolean;
  failed(): boolean;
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
  let failed = false;
  let waiting = false;
  let sub: Subscription | undefined;
  let key = '';
  let own = false;
  const notes = (): NoteRow[] => rows.filter((r): r is NoteRow => r.kind === 'note' && !!r.article);
  const draw = (): void => {
    const articles = notes();
    rowList.draw(
      own
        ? [
            ...articles.filter((r) => r.article?.draft),
            ...articles.filter((r) => !r.article?.draft),
          ]
        : articles,
    );
    changed();
  };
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
  const open = (query?: Query): void => {
    const next = query ? JSON.stringify(query) : '';
    if (next === key) return;
    sub?.close();
    sub = undefined;
    key = next;
    own = query?.source === 'profile';
    rows = [];
    count = PAGE;
    bottom = loaded = waiting = failed = false;
    paging.reset();
    if (query) {
      sub = env.engine.open(query, {
        rows: (next, _top, atBottom) => {
          rows = next;
          bottom = atBottom;
          waiting = false;
          draw();
          paging.schedule();
        },
        patch: (ops) => ((rows = applyOps(rows, ops)), draw()),
        state: (s) => {
          failed = s.phase === 'failed';
          loaded = s.phase === 'done' || (s.phase === 'live' && s.relaysAsked <= s.relaysAnswered);
          changed();
        },
      });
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
    rows: notes,
    empty: () => loaded && !notes().length,
    failed: () => failed && !notes().length,
    dispose() {
      off();
      paging.dispose();
      sub?.close();
      rowList.dispose();
    },
  };
}
