// Activity: what the people you follow did in the last seven days, one row per note they acted on. The engine merges
// the actors ("Alice and 2 others reposted"); opening the tab is the only fetch:true, paging by `next` reads what is
// retained (fetch:false). The watch is released when the tab closes or goes behind another.
import type { FollowingActivityRow } from '../engine/activity-types.ts';
import { attribute, moreText } from '../shared/attribution.ts';
import { fullTime, noteTime } from '../shared/format.ts';
import { type Child, h, replaceChildren } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { reactionLabel } from '../shared/reactions.ts';
import { actControls } from './act-controls.ts';
import { shortMore } from './act-short.ts';
import { contextCard } from './event-context.ts';
import { compactCard, missingCard } from './note-card.ts';
import { emojiImg, nameButton, plainName, unicodeEmoji } from './parts.ts';
import type { ViewEnv } from './registry.ts';

const PAGE = 40;
const ICONS = {
  reaction: 'heart',
  repost: 'repost',
  zap: 'zap',
  reply: 'reply',
  quote: 'quote',
} as const;

function mark(row: FollowingActivityRow): Child {
  const e = row.emoji;
  if (row.type !== 'reaction' || !e) return icon(ICONS[row.type]);
  return e.url && e.emoji.startsWith(':')
    ? emojiImg(e.emoji, e.url, true, e)
    : unicodeEmoji(reactionLabel(e.emoji), true);
}
/** "Alice and 2 others reposted" / 「alice ほか2人がリポスト」 (shared/attribution.ts names the one person). */
function attribution(row: FollowingActivityRow, env: ViewEnv): Child[] {
  const who = attribute([row.actor], row.others);
  return [
    who ? nameButton(who.named, env) : '',
    h(
      'span',
      { class: 'nrest' },
      shortMore(who?.more ?? 0),
      row.type === 'reaction' || row.type === 'repost' ? '' : t(`act.did.${row.type}` as Key),
    ),
  ];
}
/** The whole sentence behind the short row, for the title. */
function sentence(row: FollowingActivityRow): string {
  const who = attribute([row.actor], row.others);
  const key =
    row.type === 'reaction' || row.type === 'repost'
      ? `act.said.${row.type}`
      : `act.did.${row.type}`;
  return `${who ? plainName(who.named) : ''}${moreText(who?.more ?? 0)}${t(key as Key)}`;
}
export function activityRow(row: FollowingActivityRow, env: ViewEnv): HTMLElement {
  return h(
    'div',
    { class: 'actrow', 'data-type': row.type, 'data-note': row.id },
    h('span', { class: `nmark k-${row.type}` }, mark(row)),
    h(
      'div',
      { class: 'nmain' },
      h(
        'div',
        { class: 'actwho' },
        h('span', { class: 'actline', title: sentence(row) }, attribution(row, env)),
        h(
          'time',
          { title: fullTime(row.at) },
          noteTime(row.at, Date.now(), {
            relative: env.settings.get().relativeTime,
            lang: getLang(),
          }),
        ),
        row.type === 'reaction' || row.type === 'repost' ? actControls(row.acts?.[0], env) : null,
      ),
      row.eventContext?.[0] && (row.type === 'reaction' || row.type === 'repost')
        ? contextCard(row.eventContext[0], env)
        : row.note
          ? compactCard(row.note, env)
          : missingCard(row.id, env),
    ),
  );
}

export function mountActivity(el: HTMLElement, env: ViewEnv): () => void {
  const list = h('div', { class: 'actlist' });
  const state = h('div', { class: 'fstate muted' });
  const pages = new Map<number, readonly FollowingActivityRow[]>();
  const releases = new Set<() => void>();
  let next: number | null = null;
  let tail = 0;
  let pending = false;
  let account = env.engine.me();
  const draw = (): void => {
    const rows = [...pages.keys()].sort((a, b) => a - b).flatMap((k) => pages.get(k) ?? []);
    const seen = new Set<string>();
    replaceChildren(
      list,
      rows.filter((r) => !seen.has(r.key) && !!seen.add(r.key)).map((r) => activityRow(r, env)),
    );
    const more = h(
      'button',
      { class: 'btn', onclick: () => load(next ?? 0, false) },
      t('activity.more'),
    );
    replaceChildren(
      state,
      !account
        ? t('activity.signedout')
        : pending && !rows.length
          ? t('activity.loading')
          : !rows.length
            ? t('activity.empty')
            : pending
              ? t('activity.loading')
              : next !== null
                ? more
                : null,
    );
  };
  const releaseAll = (): void => {
    for (const release of [...releases]) release();
    releases.clear();
    pending = false;
  };
  const load = (offset: number, fetch: boolean): void => {
    if (!account || !env.engine.activity) return;
    let release: (() => void) | undefined;
    let settled = false;
    release = env.engine.activity.watch(
      { kind: 'following', account, offset, limit: PAGE, fetch },
      (out) => {
        pages.set(
          offset,
          out.rows.filter((r): r is FollowingActivityRow => r.kind === 'following'),
        );
        if (offset >= tail) [tail, next] = [offset, out.next];
        if (!out.pending) {
          settled = true;
          if (release) releases.delete(release);
        }
        pending = releases.size > 0;
        draw();
      },
    );
    if (!settled) releases.add(release);
    pending = releases.size > 0;
    draw();
  };
  const start = (): void => {
    pages.clear();
    [next, tail] = [null, 0];
    releaseAll();
    account = env.engine.me();
    load(0, true); // opening the tab is the one finite refresh
    draw();
  };
  el.classList.add('activity');
  el.append(list, state);
  // Paging by scroll: the footer coming into view asks for the next retained page, never for a refresh.
  const watcher =
    typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver(
          (e) => {
            if (e.at(-1)?.isIntersecting && next !== null && !pending) load(next, false);
          },
          { root: el, rootMargin: '0px 0px 400px 0px' },
        );
  watcher?.observe(state);
  const stopVisible = env.visible.subscribe(() => {
    if (!env.visible.get()) releaseAll();
    else if (!pages.size) start();
  });
  const stopMe = env.engine.accounts.subscribe(() => {
    if (env.engine.me() !== account) start();
  });
  start();
  return () => {
    stopVisible();
    stopMe();
    watcher?.disconnect();
    releaseAll();
  };
}
