import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { Anchor, Query, Row, SubState } from '../engine/protocol.ts';
import { subscribeDrawingSettings } from '../shared/settings.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { ability } from './can.ts';
import { mountFeedBar } from './feed-bar.ts';
import type { ListRow } from './feed-draw.ts';
import { createFlow } from './feed-flow.ts';
import { createFresh } from './feed-fresh.ts';
import { createFeedGeneration } from './feed-generation.ts';
import { mountFeedKeys } from './feed-keys.ts';
import { mountFeedKinds } from './feed-kinds.ts';
import { momentOf } from './feed-moment.ts';
import { createFeedNavigation } from './feed-navigation.ts';
import { clampFeedWindow, LIMIT, PAGE } from './feed-paging.ts';
import { createKeeper } from './feed-place.ts';
import { feedQuery } from './feed-query.ts';
import { createFeedFrame } from './feed-share.ts';
import { CHILD, DATED, OWN, RAILED } from './feed-sources.ts';
import { type FeedState, type MountFeed, showFeedState, signInButton } from './feed-state.ts';
import { feedTitle, showFeedTitle } from './feed-title.ts';
import { feedWindow, heldFresh, readHead } from './feed-window.ts';
import { mountHomeDrafts } from './home-drafts.ts';
import { createMutedFeedRows } from './muted-view.ts';
import { pauseNoteAudio } from './note-audio.ts';
import { createNoteImageQueue } from './note-image-queue.ts';
import { onOwnPublished } from './own-published.ts';
import { createPreviewWants } from './preview-wants.ts';
import { profileState, profileWindow } from './profile-window.ts';
import { watchHomeTitle } from './their-home.ts';
import { mountThread } from './thread.ts';
import { createThreadSeat } from './thread-seat.ts';
export const mountFeed: MountFeed = (el, env, kind, options) => {
  const state: FeedState = options?.state ?? loadViewState<FeedState>(env.instance);
  const save = (): void => saveViewState(env.instance, state);
  const frame = createFeedFrame(el);
  const { list, status, barSlot, tail, mount, translate } = frame;
  const drafts = kind === 'home' ? mountHomeDrafts(env) : undefined;
  const signIn = signInButton(env);
  const fresh = createFresh(el, env, kind, () => toTop());
  const thread =
    kind === 'thread' ? mountThread({ el, env, state, save, redraw: () => sync() }) : null;
  const images = createNoteImageQueue(el, env.visible);
  let rows: Row[] = [];
  const { drawn, plan: mplan } = createMutedFeedRows(
    { kind, env, list, state, save, rows: () => rows, sync: () => sync() },
    { thread, queueImage: images.add, beforeProfileRemoval: () => kinds?.remember?.() },
  );
  let shown: readonly ListRow[] = [];
  let sub: Subscription | undefined;
  const generation = createFeedGeneration(env.engine, { el, env, kind });
  let profilePending = false;
  const previews = createPreviewWants(el, () => sub, el, env.visible, list);
  let [atTop, atBottom, jump] = [true, false, false];
  let mode: 'top' | 'held-head' | 'page' = 'top';
  let outside = { count: 0, own: false };
  let outsideBaseline: number | undefined;
  let waiting: boolean | 'rail' = false;
  let sstate: SubState | undefined;
  let [account, can] = [env.engine.me(), ability(env.engine)];
  const live = DATED.has(kind) || ['bookmarks', 'notifications', 'search'].includes(kind);
  const keeper = createKeeper({
    el,
    list,
    translate,
    stretch: kind === 'thread' ? undefined : tail,
    saved: state.pos,
    fixed: () => (thread ? seatThread.place() : undefined),
    active: () => el.isConnected && env.visible.get(),
    using: () => flow.using(),
    node: (key) => drawn.node(key),
    anchors: (key) => !/^(day|th|moment):/.test(key), // dividers and drawn parts never anchor
    save: (place) => ((state.pos = place), save()),
  });
  const follows = (): boolean => live && !moment && env.visible.get() && !keys.held();
  const flow = createFlow({ el, list, keeper: () => keeper, follows, toTop: () => toTop() });
  const query = (): Query =>
    feedQuery(kind, account, state, env.engine, options?.local ?? kinds?.query());
  const request = (anchor: Anchor, before: number, after: number, liveAbove = false): void => {
    [before, after] = clampFeedWindow(before, after);
    if (kind === 'thread' && before + after > (state.extent ?? PAGE)) {
      (state.extent = Math.min(LIMIT, before + after)), save();
    }
    waiting = true;
    outsideBaseline = anchor === 'top' || mode === 'held-head' ? 0 : undefined;
    sub?.window(anchor, before, after, liveAbove);
  };
  const moment = momentOf(kind, { el, state, save, keeper, drawn, request, sync: () => sync() });
  const paintFresh = (): void => {
    const staged = drafts?.count() ?? 0;
    if (mode === 'top') {
      if (atTop && !waiting && el.scrollTop < 8) Object.assign(state, readHead(kind, rows));
      fresh.show(el.scrollTop < 8 ? 0 : staged, false, staged > 0);
    } else {
      const at = keys.held() ?? keeper.get()?.key;
      const arrivals = heldFresh(rows, live ? state : {}, at, outside, outsideBaseline);
      const own = kind === 'home' && (staged > 0 || arrivals.own);
      fresh.show(arrivals.count + staged, arrivals.more, own);
    }
  };
  const sync = (): void => {
    const flowed = flow.draw();
    const settle = keeper.hold(keys.held() ?? moment?.hold());
    drawn.draw((shown = mplan(thread?.plan(rows, sstate) ?? moment?.plan(rows) ?? rows)), () => {
      drafts?.draw(rows, drawn.node);
      showState();
    });
    kinds?.seat(rows[0] && drawn.node(rows[0].key), rows[0], rows);
    settle(), flowed(), seat();
    fresh.read(rows);
    paintFresh();
    keys.paint(), previews.sync(), nav.drawn(), nav.rows(rows, atBottom);
  };
  const seatThread = createThreadSeat(el, tail, keeper, Boolean(state.pos), drawn.node);
  const seat = (): void => void (thread && env.visible.get() && seatThread.seat(shown));
  const showState = (): void =>
    showFeedState(
      status,
      !account && OWN.has(kind) ? signIn : undefined,
      shown,
      profileState(sstate, profilePending),
      atBottom && !nav.usesHistory(),
      kind === 'search' && !state.text?.trim(),
      env.engine.accountState?.get().phase === 'failed',
      drafts?.visible() ?? false,
      kind === 'profile' ? query().show : kind,
    );
  const follow = (): void => {
    if (nav.blocked() || !sub || !env.visible.get()) return;
    sub.reading?.(keeper.get()?.key ?? rows[0]?.key ?? null);
    if (moment) return moment.follow(rows);
    if (thread && seatThread.landing()) return;
    const head = atTop || mode === 'held-head' || (mode === 'top' && outside.count > 0);
    const overflow = fresh.overflow() && !waiting;
    const followHead = el.scrollTop < 8 && head && !keys.held() && !overflow;
    if (nav.waiting() || (waiting && !(followHead && mode === 'held-head'))) return;
    const window = feedWindow(kind, rows);
    if (followHead && (mode !== 'top' || outside.count)) return (keeper.head(), showHead(window));
    if (!followHead && mode === 'top' && window.first) {
      if (window.count >= LIMIT) mode = 'page';
      else {
        mode = 'held-head';
        const after = Math.max(window.count, PAGE);
        const key = (live && readHead(kind, rows).head) || window.first;
        return request({ key }, live ? LIMIT - after : 0, after, live);
      }
    }
    const canPageNewer = mode === 'page' || (overflow && el.scrollTop < 8 && !keys.held());
    const direction = nav.next(window, atTop, atBottom, canPageNewer);
    if (direction === 'older' && window.last) nav.older(window.last, window.count);
    else if (direction === 'newer' && window.first)
      (mode = 'page'), request({ key: window.first }, PAGE, Math.min(window.count, LIMIT));
  };
  const read = (): void => (keeper.read(), fresh.read(rows), paintFresh());
  const title = (): void => showFeedTitle(env, feedTitle(kind, rows, state), state, save);
  const open = (keep = false, keepProfile = false): void => {
    const subscribe = generation.next();
    sub?.close(), (sub = undefined);
    nav.reset();
    rows = keepProfile ? profileWindow([], rows) : [];
    profilePending = kind === 'profile';
    const place = keep ? keeper.get() : undefined;
    if (!keep) (state.head = undefined), keeper.forget(keepProfile), keys.clear();
    atTop = !place;
    mode = place ? 'page' : 'top';
    atBottom = waiting = jump = false;
    outside = { count: 0, own: false };
    sstate = undefined;
    sub = subscribe(query(), {
      rows(next, top, bottom) {
        profilePending = false;
        rows = kind === 'profile' ? profileWindow(next, rows) : [...next];
        atTop = top;
        if (top && !state.head) Object.assign(state, readHead(kind, rows));
        if (top) outside = { count: 0, own: false };
        (atBottom = bottom), (waiting = false);
        nav.window();
        if (jump) (jump = false), keeper.forget();
        sync();
        if (keys.settle()) keeper.read();
        if (keeper.get() && !keeper.put() && (kind !== 'notifications' || rows.length > 0))
          keeper.forget();
        title();
        follow();
      },
      patch(ops) {
        const next = applyOps(rows, ops);
        rows = kind === 'profile' ? profileWindow(next, rows) : next;
        sync();
        title();
        nav.schedule();
      },
      timeline: nav.timeline,
      timeWindow: (w) => moment?.answer(w),
      fresh(count, ownHead) {
        outside = { count, own: ownHead };
        outsideBaseline ??= count;
        paintFresh();
        if (count && el.scrollTop < 8 && (mode !== 'page' || atTop)) follow();
      },
      state(s) {
        sstate = s;
        options?.status(s), kinds?.status?.(s), bar.status?.(s);
        thread ? sync() : showState();
        if (s.privateLists?.phase === 'ready') follow();
      },
    });
    sub.visible(env.visible.get());
    if (moment) moment.ask();
    else if (place) request({ key: place.key }, live ? LIMIT - PAGE : PAGE, PAGE, live);
    else if (!thread || !state.id || (state.extent ?? PAGE) > PAGE)
      request('top', 0, Math.max(PAGE, state.extent ?? PAGE));
    sync();
  };
  const showHead = (window?: ReturnType<typeof feedWindow>): void => {
    mode = 'top';
    fresh.show(0);
    const count = Math.max(PAGE, window?.count ?? 0);
    if (!live || !window?.last) return request('top', 0, count);
    waiting = true;
    outsideBaseline = 0;
    sub?.window('top', 0, count, false, window.last);
  };
  const toTop = (): void => {
    nav.cancelHistory();
    // Arrivals already drawn above the reader: up at once; the engine's answer only confirms it.
    if (mode === 'held-head' && !fresh.overflow() && !outside.count) keeper.forget();
    keys.clear(), (jump = true);
    showHead(live ? feedWindow(kind, rows) : undefined);
  };
  const keys = mountFeedKeys({
    el,
    list,
    env,
    closes: CHILD.has(kind),
    row: (key) => drawn.row(key),
    node: (key) => drawn.node(key),
    moved: () => (keeper.read(), follow()),
    beforeStep: () => ((jump = false), keeper.head()),
    moreBelow: () => !atBottom,
    top: () => (moment ? void (el.scrollTop = 0) : toTop()), // a moment's top: its first drawn row
  });
  mount(state, options?.head, fresh.el, drafts?.el);
  const nav = createFeedNavigation({
    el,
    frame,
    keeper,
    env,
    kind,
    follow,
    read,
    candidate: () => RAILED.has(kind) && !moment && (kind !== 'global' || Boolean(account)),
    rows: () => rows,
    head: () => (atTop && !outside.count ? feedWindow(kind, rows).first : undefined),
    page(anchor, before, intent) {
      if (intent) keys.clear();
      (mode = 'page'), request(anchor, before, PAGE);
      if (intent === 'rail' && waiting) waiting = 'rail';
    },
    retry: () => sub?.retryHistory?.(),
    seekExpired: () => void (waiting === 'rail' && ((waiting = false), nav.schedule())),
  });
  const reopen = (): void => (open(), title());
  const bar = mountFeedBar({ kind, el, slot: barSlot, state, env, save, reopen });
  const kinds = mountFeedKinds(kind, env, keeper, state, save, () => open(false, true), barSlot);
  if (state.title) env.setTitle(state.title);
  open(true);
  const owner = kind === 'their-home' ? watchHomeTitle(env, state, save, moment?.met) : undefined;
  const offVisible = env.visible.subscribe((on) => {
    sub?.visible(on);
    if (!on) nav.cancelHistory(), pauseNoteAudio(list);
    if (on) seat(), keeper.put(), nav.drawn(), nav.rows(rows, atBottom), follow();
  });
  const offAccounts = env.engine.accounts.subscribe((a) => {
    const now = ability(env.engine);
    if ((a.active ?? '') !== account)
      (account = a.active ?? ''), (can = now), drawn.clear(), open();
    else if (now !== can) (can = now), drawn.clear(), sync();
  });
  const offAccountState = env.engine.accountState?.subscribe(showState);
  const offDrafts = drafts?.watch(() => {
    const settle = keeper.hold(keys.held());
    drafts.draw(rows, drawn.node);
    settle(), paintFresh();
  });
  const offOwnPost = onOwnPublished((author) => {
    if (kind === 'global' && author === account && mode === 'top' && env.visible.get()) toTop();
  });
  const offSettings = subscribeDrawingSettings(env.settings, () => (drawn.clear(), sync()));
  return () => {
    generation.next();
    nav.dispose(), images.dispose(), offDrafts?.(), offAccountState?.();
    for (const off of [offVisible, offAccounts, offSettings, offOwnPost, bar]) off();
    kinds?.dispose(), previews.dispose(), drawn.dispose(), thread?.dispose();
    keys.dispose(), flow.dispose(), keeper.dispose(), sub?.close();
    owner?.(), fresh.dispose();
  };
};
