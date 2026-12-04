// M1: a bounded inbox list. Filtering matches people, never private message text.
import type { Account, DmConversation, DmSnapshot } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { createDmFind } from './dm-find.ts';
import { createDmListRows, dmPeers } from './dm-list-rows.ts';
import { dmEnd, dmNames, dmPeople, inboxSetup, openMessage } from './dm-parts.ts';
import { createListKeeper, type DmRailRow, dmTimeline } from './dm-rail.ts';
import { dmSubscription } from './dm-subscription.ts';
import { dmVisible, mountDmSurface } from './dm-surface.ts';
import { OLD_MESSAGES_SINCE } from './old-messages.ts';
import { how } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { mountTimeRail } from './time-rail.ts';

export function mountMessages(el: HTMLElement, env: ViewEnv): () => void {
  return mountDmSurface(el, env, (account) => mountList(el, env, account));
}
function mountList(el: HTMLElement, env: ViewEnv, account: Account): () => void {
  let snapshot: DmSnapshot | undefined,
    text = '',
    older = false,
    stopped = false,
    noInbox = account.inbox?.length === 0;
  let subscription: ReturnType<typeof dmSubscription> | undefined;
  const setup = h('div'),
    end = h('div'),
    tail = h('div', { class: 'ftail' });
  let railRows: DmRailRow[] = [];
  let lastAutomatic = '';
  let moreFrame = 0;
  const people = () => dmPeople(snapshot, account);
  const others = (c: DmConversation) => dmPeers(c, account.author.pubkey);
  const conversations = (): readonly DmConversation[] =>
    (snapshot?.conversations ?? []).filter((c) => others(c).length > 0);
  const matched = (): readonly DmConversation[] => {
    const words = text.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    return conversations().filter((c) =>
      words.every((word) => dmNames(others(c), people()).toLocaleLowerCase().includes(word)),
    );
  };
  const choose = (c: DmConversation, event?: MouseEvent): void =>
    openMessage(env, others(c), dmNames(others(c), people()), event);
  const finder = createDmFind({
    env,
    exclude: () =>
      new Set([
        account.author.pubkey,
        ...conversations()
          .filter((c) => others(c).length === 1)
          .flatMap(others),
      ]),
    choose: (author, event) =>
      openMessage(
        env,
        [author.pubkey],
        dmNames([author.pubkey], new Map([[author.pubkey, author]])),
        event,
      ),
    changed(value) {
      text = value;
      draw();
    },
    first() {
      const first = matched()[0];
      if (!first) return false;
      choose(first);
      return true;
    },
  });
  const rows = createDmListRows(env, account.author.pubkey, choose);
  function draw(): void {
    if (stopped) return;
    const current = env.engine.accounts
      .get()
      .accounts.find((a) => a.author.pubkey === account.author.pubkey);
    if (current?.inbox !== undefined) noInbox = current.inbox.length === 0;
    else if (snapshot?.phase === 'unsupported' && snapshot.error === 'not-found') noInbox = true;
    else if (snapshot?.phase === 'live' && !snapshot.error) noInbox = false;
    setup.replaceChildren(...(noInbox ? [inboxSetup(env)] : []));
    const shown = matched();
    rows.draw(shown, people(), text.trim() ? 'search' : 'inbox');
    railRows = shown.map((c) => ({ kind: 'dm', key: c.key, at: c.last.at }));
    rail.timeline(dmTimeline(railRows, Boolean(snapshot?.more && !text.trim())));
    finder.refresh();
    rule.hidden = !text.trim() || !finder.count();
    end.replaceChildren(
      text.trim() && !finder.pending() && !shown.length && !finder.count()
        ? h('div', { class: 'fstate muted' }, t('dm.none'))
        : dmEnd(snapshot, conversations().length, older, open, true),
    );
    cancelAnimationFrame(moreFrame);
    moreFrame = requestAnimationFrame(() => requestMore(true));
  }
  const open = (): void => {
    subscription?.close();
    rail.reset();
    snapshot = undefined;
    older = false;
    lastAutomatic = '';
    draw();
    subscription = dmSubscription(env, { account: account.author.pubkey }, (value) => {
      snapshot = value;
      older = false;
      draw();
    });
  };
  const requestMore = (automatic: boolean): void => {
    if (
      stopped ||
      !subscription ||
      !dmVisible(env) ||
      older ||
      !snapshot?.more ||
      snapshot.phase === 'loading' ||
      snapshot.phase === 'failed' ||
      snapshot.phase === 'unsupported' ||
      snapshot.conversations.length >= 200 ||
      text.trim() ||
      el.scrollHeight - el.scrollTop - el.clientHeight > 160
    )
      return;
    const stamp = snapshot.conversations.map((row) => row.last.id).join(':') || 'empty';
    if (automatic && lastAutomatic === stamp) return;
    lastAutomatic = stamp;
    older = true;
    draw();
    subscription.more();
  };
  const more = (): void => requestMore(false);
  const visible = (): void => requestMore(true);
  const rule = h('div', { class: 'dm-rule', hidden: true });
  // A quiet way into the read-only NIP-04 history. It is hidden only while the engine cannot serve the archive
  // (protocol < 26): opening it there would show nothing but an error.
  const oldEntry = h(
    'button',
    { class: 'dm-old-entry', hidden: true },
    icon('clock'),
    h('span', { class: 'dm-old-title' }, t('view.old-messages')),
    h('span', { class: 'faint dm-old-sub' }, t('dm.old.entry')),
    icon('right'),
  );
  const oldVisible = (): void => {
    oldEntry.hidden = (env.engine.info.get()?.version ?? 0) < OLD_MESSAGES_SINCE;
  };
  oldEntry.addEventListener('click', (event) => env.open('old-messages', undefined, how(event)));
  oldEntry.addEventListener('auxclick', (event) => {
    if (event.button !== 1) return;
    event.preventDefault();
    env.open('old-messages', undefined, how(event));
  });
  oldVisible();
  el.classList.add('chans');
  el.replaceChildren(
    h(
      'div',
      { class: 'fslot' },
      h('div', { class: 'fbar' }, h('div', { class: 'rbar' }, finder.input)),
      setup,
      oldEntry,
    ),
    rows.el,
    rule,
    finder.results,
    end,
    tail,
  );
  const rail = mountTimeRail({
    candidate: () => true,
    version: () => env.engine.info.get()?.version ?? 6,
    el,
    list: rows.el,
    tail,
    keeper: createListKeeper(el, rows.el, tail),
    rows: () => railRows,
    active: () => dmVisible(env) && Boolean(el.closest('.pane.cur')),
    seek: () => rail.window(),
  });
  el.addEventListener('scroll', more, { passive: true });
  document.addEventListener('visibilitychange', visible);
  const offs = [
    env.engine.accounts.subscribe(draw),
    env.engine.info.subscribe(oldVisible),
    env.visible.subscribe(visible),
  ];
  open();
  return () => {
    stopped = true;
    cancelAnimationFrame(moreFrame);
    document.removeEventListener('visibilitychange', visible);
    subscription?.close();
    rail.dispose();
    finder.dispose();
    offs.forEach((off) => off());
    el.removeEventListener('scroll', more);
    snapshot = undefined;
    rows.dispose();
  };
}
