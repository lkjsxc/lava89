// The Articles home (owner, 2026-12-03: 「記事に関するメインページ」): the articles of the people the reader follows
// are its body (followed-articles.ts), paged like any feed. A quiet two-part switch, the way a profile switches by
// kind, leads to Yours: the reader's own published articles (one bounded subscription, drawn as the same cards).
// Drafts kept on this device sit right under the bar in both, as unfinished work; Write is a place inside the same
// tab, always one press away on the bar.
import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { Row } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { createRowList } from './feed-draw.ts';
import { signInButton } from './feed-state.ts';
import { createFollowedArticles } from './followed-articles.ts';
import type { ViewEnv } from './registry.ts';
import { createDraftList } from './write-drafts.ts';
import type { ArticleDraft } from './write-store.ts';

const WINDOW = 60; // The reader's own articles: one window, newest first.
const settled = (phase: string | undefined): boolean => phase === 'done' || phase === 'live';
export type Section = 'followed' | 'yours';

export function mountArticlesHome(
  el: HTMLElement,
  env: ViewEnv,
  go: {
    write(draft?: ArticleDraft): void;
    section: Section | undefined;
    chose(section: Section): void;
  },
): () => void {
  let section: Section = go.section ?? 'followed';
  let rows: readonly Row[] = [];
  let loaded = false;
  let sub: Subscription | undefined;
  let as = '';
  const status = h('div', { class: 'fstate muted', role: 'status' });
  const followedList = h('div', { class: 'list' });
  const followed = createFollowedArticles(el, followedList, env, () => draw());
  const ownList = h('div', { class: 'list' });
  const drafts = createDraftList(env, (d) => go.write(d));
  const rowList = createRowList(ownList, env, false);
  const published = h('div', { class: 'wdrafts-head' }, t('articles.published'));
  const yours = h('div', { class: 'ahome-yours' }, published, ownList);
  const tabs = (['followed', 'yours'] as const).map((id) =>
    h(
      'button',
      {
        class: 'pkind',
        type: 'button',
        role: 'tab',
        onclick: () => ((section = id), go.chose(id), draw()),
      },
      t(`articles.${id}`),
    ),
  );
  const write = h(
    'button',
    { class: 'btn primary', type: 'button', onclick: () => go.write() },
    t('articles.write'),
  );
  const bar = h(
    'div',
    { class: 'ahome-bar' },
    h('div', { class: 'ahome-kinds', role: 'tablist' }, tabs),
    write,
  );
  const draw = (): void => {
    const notes = rows.filter((r) => r.kind === 'note' && r.article);
    rowList.draw(notes);
    published.hidden = !notes.length;
    tabs.forEach((tab, i) => {
      const on = (['followed', 'yours'] as const)[i] === section;
      tab.classList.toggle('on', on);
      tab.setAttribute('aria-selected', String(on));
    });
    followedList.hidden = section !== 'followed';
    yours.hidden = section !== 'yours';
    if (!as) replaceChildren(status, signInButton(env));
    else if (section === 'followed')
      status.textContent = followed.empty() ? t('articles.followed.none') : '';
    else status.textContent = loaded && !notes.length ? t('articles.none') : '';
    drafts.draw();
  };
  const open = (): void => {
    const me = env.engine.me();
    followed.open();
    if (sub && me === as) return draw();
    sub?.close();
    sub = undefined;
    as = me;
    rows = [];
    loaded = false;
    if (me) {
      sub = env.engine.open(
        { source: 'profile', account: me, pubkey: me, show: 'articles' },
        {
          rows: (next) => ((rows = next), draw()),
          patch: (ops) => ((rows = applyOps(rows, ops)), draw()),
          state: (s) => ((loaded = settled(s.phase)), draw()),
        },
      );
      sub.window('top', 0, WINDOW);
      sub.visible(env.visible.get());
    }
    draw();
  };
  el.append(h('div', { class: 'ahome' }, bar, drafts.el, followedList, yours, status));
  open();
  const offs = [
    env.engine.accounts.subscribe(open),
    env.visible.subscribe((on) => sub?.visible(on)),
  ];
  return () => {
    for (const off of offs) off();
    sub?.close();
    followed.dispose();
    rowList.dispose();
  };
}
