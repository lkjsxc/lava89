// The Follow packs tab (docs/design.md#follow-packs): public NIP-51 follow packs from the reader's own relays.
// Following (packs by people the reader follows) comes first for a signed-in reader; Everyone is every pack the
// relays returned. A card opens the pack's own tab, where its people can be followed (follow-pack.ts).
import type { FollowPackRow } from '../engine/follow-pack-types.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { keepReader } from '../shared/keep-reader.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { packCard } from './follow-pack-card.ts';
import { createPackFeed, settled } from './follow-pack-feed.ts';
import { gated } from './gated.ts';
import { hubHeader, hubTab } from './hub.ts';
import type { ViewDef, ViewEnv } from './view-def.ts';

export const FOLLOW_PACKS_SINCE = 38;
type Scope = 'following' | 'global';

function mountFollowPacks(el: HTMLElement, env: ViewEnv): () => void {
  let account = env.engine.me();
  let scope: Scope =
    loadViewState<{ scope: Scope }>(env.instance).scope ?? (account ? 'following' : 'global');
  const cards = new Map<string, { json: string; el: HTMLElement }>(); // Bound: the rows shown (at most 200).
  const tabs = {
    following: hubTab('following', 'fpacks.following', () => choose('following')),
    global: hubTab('global', 'fpacks.global', () => choose('global')),
  };
  const list = h('div', { class: 'list hub-rows fpacks-list', role: 'list' });
  const status = h('div', { class: 'fstate muted', role: 'status' });
  const feed = createPackFeed(env, () => draw());

  function effective(): Scope {
    return account ? scope : 'global'; // A visitor has nobody to follow, so no Following list.
  }
  function choose(next: Scope): void {
    scope = next;
    saveViewState(env.instance, { scope });
    open();
  }
  function open(): void {
    const s = effective();
    feed.open({
      source: 'follow-packs',
      account: account || undefined,
      ...(s === 'following' ? { show: 'following' as const } : {}),
    });
    draw();
  }
  function card(row: FollowPackRow): HTMLElement {
    const json = JSON.stringify(row);
    const old = cards.get(row.key);
    if (old?.json === json) return old.el;
    const el = packCard(row, env);
    cards.set(row.key, { json, el });
    return el;
  }
  function note(key: Key, seeEveryone = false): void {
    status.replaceChildren(
      h('span', null, t(key)),
      seeEveryone
        ? h(
            'button',
            { class: 'lnk fpacks-all', type: 'button', onclick: () => choose('global') },
            t('fpacks.seeEveryone'),
          )
        : '',
    );
  }
  function draw(): void {
    const s = effective();
    tabs.following.hidden = !account;
    for (const [id, tab] of Object.entries(tabs)) {
      tab.classList.toggle('on', id === s);
      tab.setAttribute('aria-selected', String(id === s));
    }
    const rows = feed.rows;
    const keep = new Set(rows.map((r) => r.key));
    for (const key of cards.keys()) if (!keep.has(key)) cards.delete(key);
    const restore = keepReader(list);
    list.replaceChildren(...rows.map(card));
    restore();
    const state = feed.state;
    if (rows.length) status.replaceChildren();
    else if (state?.phase === 'failed') note('feed.failed');
    else if (!settled(state)) note('fpacks.loading');
    else if (s === 'following') note('fpacks.empty.following', true);
    else note('fpacks.empty.global');
  }

  el.classList.add('view', 'fpacks', 'hub-list');
  el.replaceChildren(
    h(
      'div',
      { class: 'fpacks-head' },
      hubHeader('fpacks.scope', [tabs.following, tabs.global]),
      h('p', { class: 'fpacks-basis faint' }, t('fpacks.basis')),
    ),
    list,
    status,
  );
  open();
  const offs = [
    env.engine.accounts.subscribe((a) => {
      if ((a.active ?? '') === account) return;
      account = a.active ?? '';
      cards.clear();
      open();
    }),
    env.visible.subscribe((on) => feed.visible(on)),
  ];
  return () => {
    for (const off of offs) off();
    feed.close();
  };
}

export const followPacksView: ViewDef = {
  id: 'follow-packs',
  share: 'own',
  title: 'view.follow-packs',
  hint: 'view.follow-packs.hint',
  launch: true,
  aliases:
    'follow packs starter packs people lists discover who to follow nip51 39089 フォローパック スターターパック おすすめ 人を探す',
  since: FOLLOW_PACKS_SINCE,
  mount: gated(FOLLOW_PACKS_SINCE, 'fpacks.unsupported', mountFollowPacks),
};
