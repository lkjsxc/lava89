import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { Author, NoteRow, Query, Row } from '../engine/protocol.ts';
import { createRowList } from './feed-draw.ts';
import { createFeedPaging, LIMIT, PAGE } from './feed-paging.ts';
import { unnamed } from './parts.ts';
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

/** The default scope needs evidence about the follow list, independent of article availability. */
function watchArticleFollows(
  env: ViewEnv,
  owner: HTMLElement,
  account: string,
  changed: (hasFollows: boolean) => void,
): () => void {
  let rows: readonly Row[] | undefined;
  let answered = false;
  const report = (): void => {
    if (!rows) return;
    if (rows.some((row) => row.kind === 'person' && row.author.pubkey !== account)) changed(true);
    else if (answered) changed(false);
  };
  const sub = env.engine.open(
    { source: 'following', account, pubkey: account },
    {
      rows(next) {
        rows = next;
        report();
      },
      patch(ops) {
        rows = applyOps(rows ?? [], ops);
        report();
      },
      state(state) {
        answered =
          state.phase === 'done' ||
          (state.phase === 'live' &&
            state.relaysAnswered > 0 &&
            state.relaysAnswered >= state.relaysAsked);
        report();
      },
    },
    owner,
  );
  sub.window('top', 0, 2);
  sub.visible(true);
  return () => sub.close();
}

export function createArticleDefault(env: ViewEnv, owner: HTMLElement, changed: () => void) {
  let account = '';
  let hasFollows = true;
  let release: (() => void) | undefined;
  const refresh = (): void => {
    release?.();
    release =
      account && env.visible.get()
        ? watchArticleFollows(env, owner, account, (next) => {
            if (hasFollows === next) return;
            hasFollows = next;
            changed();
          })
        : undefined;
  };
  const off = env.visible.subscribe(refresh);
  return {
    scope: (): 'followed' | 'everyone' => (hasFollows ? 'followed' : 'everyone'),
    follow(next: string) {
      if (account === next) return;
      account = next;
      hasFollows = true;
      refresh();
    },
    dispose() {
      off();
      release?.();
    },
  };
}

/** Activity picks are finite reads, so their cards lease public profiles separately from the main window. */
export function createArticlePickAuthors(env: ViewEnv, owner: HTMLElement, draw: () => void) {
  let requested = new Set<string>();
  let pending: Subscription[] = [];
  const people = new Map<string, Author>();
  const close = (): void => {
    pending.forEach((sub) => sub.close());
    pending = [];
  };
  return {
    withAuthor(row: NoteRow): NoteRow {
      const profile = unnamed(row.author) ? people.get(row.author.pubkey) : undefined;
      if (!profile) return row;
      const { followed, muted } = row.author;
      return { ...row, author: { ...profile, followed, muted } };
    },
    show(rows: readonly NoteRow[]) {
      // The activity source reads at most 40 cards and each profile request accepts 32 keys.
      const keys = [
        ...new Set(rows.filter((row) => unnamed(row.author)).map((row) => row.author.pubkey)),
      ];
      if (keys.length === requested.size && keys.every((key) => requested.has(key))) return;
      requested = new Set(keys);
      for (const key of people.keys()) if (!requested.has(key)) people.delete(key);
      close();
      for (let start = 0; start < keys.length; start += 32) {
        const authors = keys.slice(start, start + 32);
        let batch: readonly Row[] = [];
        const update = (next: readonly Row[]): void => {
          batch = next;
          for (const key of authors) people.delete(key);
          for (const row of batch) {
            if (row.kind === 'person' && row.author.profileId)
              people.set(row.author.pubkey, row.author);
          }
          draw();
        };
        const sub = env.engine.open(
          { source: 'people', authors },
          { rows: update, patch: (ops) => update(applyOps(batch, ops)) },
          owner,
        );
        sub.window('top', 0, authors.length);
        sub.visible(true);
        pending.push(sub);
      }
    },
    dispose: close,
  };
}
