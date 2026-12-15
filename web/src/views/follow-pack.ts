// A follow pack's own tab (docs/design.md#follow-packs): cover, title, author, description, then its people in the
// pack's order with who the reader already follows. Follow new adds everyone not followed yet in one signed edit of
// the follow list (`follow.many`), Follow selected adds the ticked ones; each person also has the usual toggle.
import { relativeTime } from '../shared/format.ts';
import { h, syncChildren } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { ability, drawOff } from './can.ts';
import { packCounts, packCover } from './follow-pack-card.ts';
import { createPackFeed, settled } from './follow-pack-feed.ts';
import { createMembers } from './follow-pack-members.ts';
import {
  createPicks,
  type ExactPack,
  exactPack,
  followManyAction,
  fresh,
  shownPeople,
} from './follow-pack-pick.ts';
import { memberRow } from './follow-pack-row.ts';
import { FOLLOW_PACKS_SINCE, followPacksView } from './follow-packs.ts';
import { gated } from './gated.ts';
import { act } from './note-actions.ts';
import { copy, faceButton, nameButton } from './parts.ts';
import type { ViewDef, ViewEnv } from './view-def.ts';

function mountFollowPack(el: HTMLElement, env: ViewEnv): () => void {
  const saved = loadViewState<{ address: string; ref: string }>(env.instance);
  if (saved.address || !saved.ref) return mountPack(el, env, saved.address ?? '');
  // Opened from a link (naddr): the engine reads the pack's address from it once, and the tab keeps that address.
  let closed = false;
  let off: (() => void) | undefined;
  el.replaceChildren(h('div', { class: 'fstate muted', role: 'status' }, t('fpack.looking')));
  void env.engine.act({ a: 'link.check', route: 'a', ref: saved.ref }).then((r) => {
    if (closed) return;
    const address = r.ok && r.id?.startsWith('39089:') ? r.id : '';
    if (address) saveViewState(env.instance, { ...saved, address });
    off = mountPack(el, env, address);
  });
  return () => {
    closed = true;
    off?.();
  };
}

function mountPack(el: HTMLElement, env: ViewEnv, address: string): () => void {
  let account = env.engine.me();
  let busy = false;
  let sent: number | undefined;
  const picks = createPicks();
  const nodes = new Map<string, { sig: string; el: HTMLElement }>(); // Bound: the members shown.
  const head = h('header', { class: 'fpack-head' });
  const bar = h('div', { class: 'fpack-bar' });
  const list = h('div', { class: 'list fpack-people' });
  const status = h('div', { class: 'fstate muted', role: 'status' });
  const pack = createPackFeed(env, () => draw());
  const members = createMembers(env, address, () => draw());
  const exact = (): ExactPack | undefined => exactPack(pack.rows, address, account);

  function follow(pubkeys: readonly string[]): void {
    const at = exact();
    // The edit names the revision the reader selected from, as the account it was read for.
    if (!at || !pubkeys.length || busy || env.engine.me() !== account) return;
    busy = true;
    sent = undefined;
    draw();
    void act(env, (as) => followManyAction(at, as, pubkeys)).then((ok) => {
      busy = false;
      if (ok) {
        sent = pubkeys.length;
        picks.clear();
      }
      draw();
    });
  }
  // The bar's controls are made once and updated in place, so the keyboard stays on them across redraws.
  const counts = h('span', { class: 'muted fpack-count' });
  const done = h('span', { class: 'faint' }, t('fpack.allFollowed'));
  const all = h('input', { type: 'checkbox', class: 'fpack-pick', 'data-f': 'pick-all' });
  const allLabel = h('label', { class: 'fpack-all' }, all, t('fpack.selectNew'));
  const followSome = h('button', { class: 'btn', type: 'button', 'data-f': 'follow-selected' });
  const followNew = h('button', { class: 'btn primary', type: 'button', 'data-f': 'follow-new' });
  const acts = h('div', { class: 'fpack-acts' }, allLabel, followSome, followNew);
  bar.append(counts, done, acts);
  all.addEventListener('change', () => {
    for (const r of fresh(exact())) picks.set(r.author.pubkey, all.checked);
    draw();
  });
  followSome.addEventListener('click', () => follow(picks.chosen(exact())));
  followNew.addEventListener('click', () => follow(fresh(exact()).map((r) => r.author.pubkey)));

  function drawHead(): void {
    const row = pack.rows[0];
    if (!row) return head.replaceChildren();
    env.setTitle(row.title);
    head.replaceChildren(
      packCover(row.image, env, 'fpack-banner') ?? '',
      h('h2', { class: 'fpack-name', dir: 'auto' }, row.title),
      h(
        'div',
        { class: 'fpack-by' },
        faceButton(row.author, env, 'av sm'),
        nameButton(row.author, env, 'name fpack-author'),
        row.mine ? h('span', { class: 'badge' }, t('fpacks.mine')) : '',
        h('span', { class: 'faint fpack-age' }, relativeTime(row.at, Date.now(), getLang())),
      ),
      row.description ? h('p', { class: 'fpack-about', dir: 'auto' }, row.description) : '',
      row.limited
        ? h('p', { class: 'faint fpack-limited' }, t('fpack.limited', { count: 500 }))
        : '',
    );
  }
  function drawBar(at: ExactPack | undefined): void {
    bar.hidden = !at; // absent-by-view: a batch waits for the pack's whole membership for this account
    if (!at) return;
    const news = fresh(at);
    const some = picks.chosen(at);
    const can = ability(env.engine);
    counts.textContent = packCounts({
      members: at.people.length,
      followed: at.people.filter((r) => r.followed).length,
    });
    done.hidden = news.length > 0; // absent-by-view: someone is left to follow
    acts.hidden = !news.length; // absent-by-view: everyone is followed
    // Selecting only feeds Follow selected, which needs a key: without one there is nothing to select for.
    allLabel.hidden = can !== 'ok';
    all.checked = news.length > 0 && some.length === news.length;
    all.indeterminate = some.length > 0 && some.length < news.length;
    all.disabled = busy;
    followSome.hidden = !some.length; // absent-by-view: nothing selected
    followSome.textContent = t('fpack.followSelected', { count: some.length });
    followNew.textContent = t('fpack.followNew', { count: news.length });
    for (const b of [followSome, followNew]) {
      b.disabled = busy;
      drawOff(b, can);
    }
  }
  function drawPeople(at: ExactPack | undefined): void {
    const can = ability(env.engine);
    const m = {
      env,
      can,
      busy,
      selected: (p: string) => picks.has(p),
      select: (p: string, on: boolean) => (picks.set(p, on), draw()),
    };
    const keep = new Set<string>();
    const els = (at ? shownPeople(at, members.rows) : []).map((row) => {
      keep.add(row.key);
      const sig = JSON.stringify([row, picks.has(row.author.pubkey), busy, can]);
      const old = nodes.get(row.key);
      if (old?.sig === sig) return old.el;
      const next = memberRow(row, m);
      // The keyboard stays on the control it was on when the row is redrawn.
      const focus = old?.el.contains(document.activeElement)
        ? (document.activeElement as HTMLElement).dataset.f
        : undefined;
      old?.el.replaceWith(next);
      if (focus) next.querySelector<HTMLElement>(`[data-f="${focus}"]`)?.focus();
      nodes.set(row.key, { sig, el: next });
      return next;
    });
    for (const key of nodes.keys()) if (!keep.has(key)) nodes.delete(key);
    syncChildren(list, els);
  }
  function draw(): void {
    const at = exact();
    picks.bind(at, account);
    drawHead();
    drawBar(at);
    drawPeople(at);
    const found = pack.rows.length > 0;
    const say = (key: Key, vars?: Record<string, number>): void =>
      status.replaceChildren(t(key, vars));
    if (busy) say('fpack.sending');
    else if (sent !== undefined) say(sent === 1 ? 'fpack.sent.one' : 'fpack.sent', { count: sent });
    else if (pack.state?.phase === 'failed') say('feed.failed');
    else if (!found) say(!address || settled(pack.state) ? 'fpack.notFound' : 'fpack.looking');
    else if (!at) say('fpack.membersLoading');
    else status.replaceChildren();
  }
  function open(): void {
    nodes.clear();
    picks.clear();
    if (!address) return draw(); // Nothing to ask relays for.
    pack.open({ source: 'follow-packs', tag: address, account: account || undefined });
    members.open(account);
    draw();
  }

  let frame = 0;
  const onScroll = (): void => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const top = el.getBoundingClientRect().top;
      const first = [...nodes.values()].find((n) => n.el.getBoundingClientRect().bottom > top);
      const key = first?.el.dataset.key;
      if (key) members.reading(key);
    });
  };
  el.classList.add('fpack-view');
  el.addEventListener('scroll', onScroll, { passive: true });
  el.replaceChildren(h('div', { class: 'fpack-page' }, head, bar, list, status));
  env.menu(() => {
    const naddr = pack.rows[0]?.naddr;
    return naddr ? [{ label: t('fpack.copy'), run: () => void copy(env, naddr) }] : [];
  });
  open();
  const offs = [
    env.engine.accounts.subscribe((a) => {
      if ((a.active ?? '') === account) return draw(); // Capability may have changed.
      account = a.active ?? '';
      open();
    }),
    env.visible.subscribe((on) => {
      pack.visible(on);
      members.visible(on);
    }),
  ];
  return () => {
    cancelAnimationFrame(frame);
    el.removeEventListener('scroll', onScroll);
    for (const off of offs) off();
    env.menu(() => []);
    pack.close();
    members.close();
  };
}

export const followPackView: ViewDef = {
  id: 'follow-pack',
  share: 'unsupported',
  title: 'view.follow-pack',
  launch: false,
  since: FOLLOW_PACKS_SINCE,
  mount: gated(FOLLOW_PACKS_SINCE, 'fpacks.unsupported', mountFollowPack),
};

/** The list tab and a pack's own tab, in the order New tab offers them. */
export const followPackViews: readonly ViewDef[] = [followPacksView, followPackView];
