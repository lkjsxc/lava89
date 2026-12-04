import type { Subscription } from '../engine/client.ts';
import { applyOps } from '../engine/ops.ts';
import type { Anchor, Query, Row, SubState } from '../engine/protocol.ts';
import { subscribeDrawingSettings } from '../shared/settings.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { ability } from './can.ts';
import { mountFeedBar } from './feed-bar.ts';
import type { ListRow } from './feed-draw.ts';
import { createFresh } from './feed-fresh.ts';
import { createFeedGeneration } from './feed-generation.ts';
import { mountFeedKeys } from './feed-keys.ts';
import { mountFeedKinds } from './feed-kinds.ts';
import { momentOf } from './feed-moment.ts';
import { clampFeedWindow, createFeedPaging, LIMIT, PAGE } from './feed-paging.ts';
import { createKeeper } from './feed-place.ts';
import { feedQuery } from './feed-query.ts';
import { mountScrub } from './feed-scrub.ts';
import { createFeedFrame } from './feed-share.ts';
import { CHILD, DATED, OWN, RAILED } from './feed-sources.ts';
import { type FeedState, type MountFeed, showFeedState, signInButton } from './feed-state.ts';
import { feedTitle, showFeedTitle } from './feed-title.ts';
import { feedWindow, heldFresh, isOwnNote } from './feed-window.ts';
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
import { mountTimeRail } from './time-rail.ts';
export const mountFeed: MountFeed = (el, env, kind, options) => {
  const state: FeedState = options?.state ?? loadViewState<FeedState>(env.instance);
  const save = (): void => saveViewState(env.instance, state);
  const { list, status, barSlot, tail, mount } = createFeedFrame(el);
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
  const previews = createPreviewWants(el, () => sub, el, env.visible);
  let atTop = true,
    atBottom = false;
  let mode: 'top' | 'held-head' | 'page' = 'top';
  let outside = { count: 0, own: false };
  let outsideBaseline: number | undefined;
  let waiting: boolean | 'rail' = false;
  let sstate: SubState | undefined;
  let account = env.engine.me(),
    can = ability(env.engine);
  let jump = false;
  const live = DATED.has(kind) || ['bookmarks', 'notifications', 'search'].includes(kind);
  const keeper = createKeeper({
    el,
    list,
    translate: (px) => el.style.setProperty('--feed-shift', px ? `${px}px` : ''),
    stretch: kind === 'thread' ? undefined : tail,
    saved: state.pos,
    fixed: () => (thread ? seatThread.place() : undefined),
    active: () => el.isConnected && env.visible.get(),
    node: (key) => drawn.node(key),
    anchors: (key) => !/^(day|th|moment):/.test(key), // dividers and drawn parts never anchor
    save: (place) => ((state.pos = place), save()),
  });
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
      if (atTop && !waiting && el.scrollTop < 8) state.head = feedWindow(kind, rows).first;
      fresh.show(el.scrollTop < 8 ? 0 : staged, false, staged > 0);
    } else {
      const own = staged > 0 || (outside.count > 0 ? outside.own : isOwnNote(rows[0]));
      const at = keys.held() ?? keeper.get()?.key;
      const arrivals = heldFresh(rows, live ? state.head : undefined, at, outside, outsideBaseline);
      fresh.show(arrivals.count + staged, arrivals.more, kind === 'home' && own);
    }
  };
  const sync = (): void => {
    const settle = keeper.hold(keys.held() ?? moment?.hold());
    drawn.draw((shown = mplan(thread?.plan(rows, sstate) ?? moment?.plan(rows) ?? rows)));
    drafts?.draw(rows, drawn.node);
    kinds?.seat(rows[0] && drawn.node(rows[0].key), rows[0]);
    showState();
    settle();
    seat();
    fresh.read(rows);
    paintFresh();
    keys.paint(), previews.sync(), rail.rowsChanged();
  };
  const seatThread = createThreadSeat(el, tail, keeper, Boolean(state.pos), drawn.node);
  const seat = (): void => void (thread && env.visible.get() && seatThread.seat(shown));
  const showState = (): void =>
    showFeedState(
      status,
      !account && OWN.has(kind) ? signIn : undefined,
      shown,
      profileState(sstate, profilePending),
      atBottom,
      kind === 'search' && !state.text,
      env.engine.accountState?.get().phase === 'failed',
      drafts?.visible() ?? false,
      kind === 'profile' ? query().show : undefined,
    );
  const follow = (): void => {
    if (rail.busy() || !sub || !env.visible.get()) return;
    sub.reading?.(keeper.get()?.key ?? rows[0]?.key ?? null);
    if (moment) return moment.follow(rows);
    if (thread && seatThread.landing()) return;
    const head = atTop || mode === 'held-head' || (mode === 'top' && outside.count > 0);
    const overflow = fresh.overflow() && !waiting;
    const followHead = el.scrollTop < 8 && head && !keys.held() && !overflow;
    if (waiting && !(followHead && mode === 'held-head')) return;
    const window = feedWindow(kind, rows);
    if (followHead && (mode !== 'top' || outside.count)) return (keeper.head(), showHead(window));
    if (!followHead && mode === 'top' && window.first) {
      if (window.count >= LIMIT) mode = 'page';
      else {
        mode = 'held-head';
        const after = Math.max(window.count, PAGE);
        return request({ key: window.first }, live ? LIMIT - after : 0, after, live);
      }
    }
    const canPageNewer = mode === 'page' || (overflow && el.scrollTop < 8 && !keys.held());
    const direction = paging.next(window, atTop, atBottom, canPageNewer);
    if (direction === 'older' && window.last) {
      (mode = 'page'), request({ key: window.last }, Math.min(window.count, LIMIT), PAGE);
    } else if (direction === 'newer' && window.first)
      (mode = 'page'), request({ key: window.first }, PAGE, Math.min(window.count, LIMIT));
  };
  const read = (): void => (keeper.read(), fresh.read(rows), paintFresh());
  const paging = createFeedPaging(el, follow, read);
  const title = (): void => showFeedTitle(env, feedTitle(kind, rows, state), state, save);
  const open = (keep = false, keepProfile = false): void => {
    const subscribe = generation.next();
    sub?.close(), (sub = undefined);
    rail.reset();
    paging.reset();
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
        if (top)
          (state.head ??= feedWindow(kind, rows).first), (outside = { count: 0, own: false });
        atBottom = bottom;
        waiting = false;
        rail.window();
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
        paging.schedule();
      },
      timeline: (next) => rail.timeline(next),
      timeWindow: (w) => moment?.answer(w),
      fresh(count, ownHead) {
        outside = { count, own: ownHead };
        outsideBaseline ??= count;
        paintFresh();
        if (count && el.scrollTop < 8 && (mode !== 'page' || atTop)) follow();
      },
      state(s) {
        sstate = s;
        options?.status(s);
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
  const pin = mount(state, options?.head, fresh.el, drafts?.el);
  const rail = mountTimeRail({
    candidate: () => RAILED.has(kind) && !moment && (kind !== 'global' || Boolean(account)),
    version: () => env.engine.info.get()?.version ?? 5,
    el,
    list,
    tail,
    keeper,
    rows: () => rows,
    head: () => (atTop && !outside.count ? feedWindow(kind, rows).first : undefined),
    active: () => env.visible.get() && Boolean(el.closest('.pane.cur')),
    seek(anchor) {
      keys.clear(), (mode = 'page'), paging.reset(), request(anchor, PAGE, PAGE);
      if (waiting) waiting = 'rail';
    },
    seekExpired: () => void (waiting === 'rail' && ((waiting = false), paging.schedule())),
  });
  const offInfo = env.engine.info.subscribe(rail.sync);
  const scrub = mountScrub({ el, pin, list, row: (key) => drawn.row(key) });
  const reopen = (): void => (open(), title());
  const bar = mountFeedBar({ kind, el, slot: barSlot, state, env, save, reopen });
  const kinds = mountFeedKinds(kind, env, keeper, state, save, () => open(false, true), barSlot);
  if (state.title) env.setTitle(state.title);
  open(true);
  const owner = kind === 'their-home' ? watchHomeTitle(env, state, save, moment?.met) : undefined;
  const offVisible = env.visible.subscribe((on) => {
    sub?.visible(on);
    if (!on) pauseNoteAudio(list);
    if (on) seat(), keeper.put(), rail.rowsChanged(), follow();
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
    paging.dispose(), images.dispose(), offDrafts?.(), offAccountState?.();
    for (const off of [offVisible, offInfo, offAccounts, offSettings, offOwnPost, bar]) off();
    kinds?.dispose(), scrub();
    previews.dispose(), drawn.dispose(), rail.dispose(), thread?.dispose();
    keys.dispose(), keeper.dispose(), sub?.close();
    owner?.(), fresh.dispose();
  };
};
