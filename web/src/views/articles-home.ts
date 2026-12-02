// The Articles home (owner, 2026-12-03: 「記事に関するメインページ」): the reader's drafts kept on this device and the
// articles they published, with Write as a place inside the same tab. Published articles are one bounded engine
// subscription (the reader's own Articles list); they draw as the cards every list uses. Articles by people the
// reader follows need an engine query for them (see docs/articles.md) and are not drawn here.
import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { Row } from '../engine/protocol.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { createRowList } from './feed-draw.ts';
import { signInButton } from './feed-state.ts';
import type { ViewEnv } from './registry.ts';
import { createDraftList } from './write-drafts.ts';
import type { ArticleDraft } from './write-store.ts';

const WINDOW = 60; // The reader's own articles: one window, newest first.
const settled = (phase: string | undefined): boolean => phase === 'done' || phase === 'live';

export function mountArticlesHome(
  el: HTMLElement,
  env: ViewEnv,
  go: { write(draft?: ArticleDraft): void },
): () => void {
  let rows: readonly Row[] = [];
  let loaded = false;
  let sub: Subscription | undefined;
  let as = '';
  const status = h('div', { class: 'fstate muted', role: 'status' });
  const list = h('div', { class: 'list' });
  const drafts = createDraftList(env, (d) => go.write(d));
  const rowList = createRowList(list, env, false);
  const write = h(
    'button',
    { class: 'btn primary', type: 'button', onclick: () => go.write() },
    t('articles.write'),
  );
  const bar = h('div', { class: 'ahome-bar' }, write);
  const published = h('div', { class: 'wdrafts-head' }, t('articles.published'));
  const draw = (): void => {
    const notes = rows.filter((r) => r.kind === 'note' && r.article);
    rowList.draw(notes);
    published.hidden = !notes.length;
    if (!as) replaceChildren(status, signInButton(env));
    else status.textContent = loaded && !notes.length ? t('articles.none') : '';
    drafts.draw();
  };
  const open = (): void => {
    const me = env.engine.me();
    if (sub && me === as) return;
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
  el.append(h('div', { class: 'ahome' }, bar, drafts.el, published, list, status));
  open();
  const offs = [
    env.engine.accounts.subscribe(open),
    env.visible.subscribe((on) => sub?.visible(on)),
  ];
  return () => {
    for (const off of offs) off();
    sub?.close();
    rowList.dispose();
  };
}
