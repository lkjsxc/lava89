import type { EngineConfig, FromEngine, ToEngine } from '../protocol.ts';
import { PROTOCOL_VERSION } from '../protocol.ts';
import { failedAccountInput } from './account-failure.ts';
import { setLegacyActs } from './act-targets.ts';
import { createActions } from './actions.ts';
import { activityInput } from './activity.ts';
import { mockArticle } from './article-preview.ts';
import { badgeStateOf } from './badges.ts';
import { createCheckMock } from './check.ts';
import { createCore } from './core.ts';
import { createPrivateMock } from './dm.ts';
import { emojiHistoryInput } from './emoji-lists.ts';
import { addStress } from './fixtures-stress.ts';
import { addThreads } from './fixtures-thread.ts';
import { createFollowCareMock } from './follow-care.ts';
import { projectHidden, unshownOf } from './hidden.ts';
import { liveWindow } from './live-window.ts';
import { privateListState } from './private-lists.ts';
import { select } from './query.ts';
import { searchWindow } from './search-window.ts';
import { createSignerAuthMock } from './signer-auth.ts';
import { createMockSignerFixtures } from './signer-fixtures.ts';
import { mockStats } from './stats.ts';
import { createStorageMock } from './storage.ts';
import { stubInput } from './stubs.ts';
import type { MockEngineSub } from './subscription.ts';
import { createMockSync } from './sync.ts';
import { seekTime } from './time-window.ts';
import { timeKey } from './timeline.ts';
import { createTrendingMock } from './trending.ts';
import { createWalletMock } from './wallet.ts';
import { createZapMock, zapEvidenceOf } from './zaps.ts';
export type MockEngine = {
  handle(msg: ToEngine): void;
  dispose(): void;
  readonly authorization: ReturnType<typeof createSignerAuthMock>;
  readonly signerFixtures: ReturnType<typeof createMockSignerFixtures>;
};
export type Core = ReturnType<typeof createCore>;
export function createMockEngine(
  emit: (msg: FromEngine) => void,
  now = Date.now,
  boot: { accountError?: 'internal'; signerOwnership?: boolean; waitForConfig?: boolean } = {},
): MockEngine {
  const observers: Array<(msg: FromEngine) => void> = [];
  const post = (msg: FromEngine): void => {
    for (const observe of observers) observe(msg);
    emit(projectHidden(msg, 'sub' in msg ? core.subs.get(msg.sub)?.revealed : undefined));
  };
  const core: Core = createCore(post, now);
  const sync = createMockSync(post);
  const { world, subs, later } = core;
  let nextStatsView = 0;
  const act = createActions(core);
  const authorization = createSignerAuthMock(post, now);
  const signerFixtures = createMockSignerFixtures(core);
  observers.push(authorization.observe);
  const dm = createPrivateMock(core, boot.signerOwnership ? signerFixtures : undefined);
  const [storage, zaps] = [createStorageMock(post), createZapMock(core)];
  const [check, trending] = [createCheckMock(core, post), createTrendingMock(core)];
  const wallet = createWalletMock(post, zaps.nutzap);
  const followCare = createFollowCareMock(core, post);
  observers.unshift(zaps.observe, wallet.observe);
  let config: EngineConfig = { language: 'en', heuristics: true, prefetch: true };
  let liveTimer: ReturnType<typeof setInterval> | undefined;
  let started = false,
    stopped = false;
  const live = (): void => {
    clearInterval(liveTimer);
    if (config.mock?.live === false) return;
    liveTimer = setInterval(() => act.tick(), 2600);
  };
  const start = (): void => {
    if (started) return;
    started = true;
    post({
      t: 'ready',
      version: PROTOCOL_VERSION,
      engine: 'mock',
      ...(boot.accountError ? { accountError: { code: boot.accountError } } : {}),
    });
    if (boot.accountError) return;
    core.accounts();
    core.status();
    live();
  };
  if (!boot.waitForConfig) later(40, start);
  const dispose = (): void => {
    stopped = true;
    storage.dispose();
    authorization.dispose();
    signerFixtures.dispose();
    act.dispose();
    dm.dispose();
    zaps.dispose();
    wallet.dispose();
    clearInterval(liveTimer);
    core.dispose();
  };
  return {
    authorization,
    signerFixtures,
    handle(msg) {
      if (stopped || storage.handle(msg) || sync(msg)) return;
      if (emojiHistoryInput(core, msg) || followCare(msg)) return;
      if (activityInput(core, msg)) return;
      if (stubInput(core, post, msg) || check(msg)) return;
      if (boot.accountError) {
        if (msg.t === 'detach') return dispose();
        start();
        if (msg.t === 'stats') post({ t: 'stats', req: msg.req, stats: mockStats(core) });
        else if (msg.t === 'article.preview')
          post({ t: 'article.preview', req: msg.req, ...mockArticle(msg.markdown) });
        else failedAccountInput(post, msg);
        return;
      }
      if (authorization.handle(msg) || zaps.handle(msg) || trending.handle(msg)) return;
      if (wallet.handle(msg)) return;
      if (dm.handle(msg)) return;
      if (msg.t === 'note.outbox') return act.notes.query(msg.account, msg.keys);
      if (msg.t === 'note.discard') return act.notes.discard(msg.account, msg.key);
      if (msg.t === 'upload.cancel') return act.cancelUpload(msg.req);
      if (msg.t === 'stats') post({ t: 'stats', req: msg.req, stats: mockStats(core) });
      else if (msg.t === 'article.preview')
        post({ t: 'article.preview', req: msg.req, ...mockArticle(msg.markdown) });
      else if (msg.t === 'cache.hold') {
        if (subs.has(msg.sub))
          post({
            t: 'cache.reconcile',
            sub: msg.sub,
            removedKeys: [],
            invalidProfileIds: [],
            removedQuoteIds: [],
          });
      } else if (msg.t === 'rowAtTime') {
        const row = subs
          .get(msg.sub)
          ?.entries.map((e) => e.row())
          .find((r) => 'at' in r && r.at <= msg.at);
        post({
          t: 'rowAtTime',
          req: msg.req,
          sub: msg.sub,
          key: row?.key,
          at: row && 'at' in row ? row.at : undefined,
          cached: true,
        });
      } else if (msg.t === 'heartbeat') post({ t: 'heartbeat' });
      else if (msg.t === 'detach') {
        authorization.dispose();
        signerFixtures.dispose();
        act.dispose();
        clearInterval(liveTimer);
        core.dispose();
      } else if (msg.t === 'relays') {
        if (msg.relays.length > 16) return;
        world.state.relays = [...msg.relays];
        core.resync((q) => q.source === 'relays', true);
        core.status();
      } else if (msg.t === 'reading' || msg.t === 'preview' || msg.t === 'references')
        /* fixtures already contain the answer */ return;
      else if (msg.t === 'publicKey') act.publicKey(msg);
      else if (msg.t === 'signed') {
        if (!signerFixtures.signed(msg)) act.signed(msg);
      } else if (msg.t === 'configure') {
        config = msg.config;
        world.linkPreviews = config.linkPreviews !== false;
        world.customEmoji = config.mock?.emoji !== 'none';
        core.clientTag = config.clientTag !== false;
        [core.slow, core.followCare] = [config.mock?.slow, config.mock?.followCare];
        zaps.setFixtureDelay(config.mock?.zapReceiptAfterMs);
        wallet.choose(config.mock?.wallet);
        setLegacyActs(config.mock?.legacyActs === true);
        if (config.mock?.threads) addThreads(world);
        if (config.mock?.stress) addStress(world);
        if (!started && config.mock?.signer) core.who.signWith(config.mock.signer);
        if (!started && config.mock?.accounts === 'none') core.who.clear();
        if (!started && config.mock?.follows === 'none') world.state.following.clear();
        if (started) live();
        else start();
      } else if (msg.t === 'hint') {
        const { visibleSubs, pageHidden } = msg.hint;
        const visible = new Set(pageHidden ? [] : visibleSubs);
        for (const sub of subs.values()) sub.visible = visible.has(sub.id);
      } else if (msg.t === 'open') {
        const s: MockEngineSub = {
          id: msg.sub,
          query: msg.query,
          statsId: subs.get(msg.sub)?.statsId ?? `view-${++nextStatsView}`,
          visible: msg.visible !== false,
          entries: select(world, msg.query, core.me(), core.profileWritable()),
          start: 0,
          end: 0,
          live: false,
          windowed: false,
          fresh: 0,
          ops: [],
        };
        subs.set(s.id, s);
        post({ t: 'cache.policy', sub: s.id, allow: true });
        core.opened(s);
        const nobody =
          !core.me() && ['home', 'notifications', 'bookmarks'].includes(msg.query.source);
        const done =
          nobody ||
          ![
            'home',
            'global',
            'custom',
            'hashtag',
            'search',
            'profile',
            'thread',
            'list',
            'relay',
            'notifications',
            'channel',
          ].includes(msg.query.source);
        post({
          t: 'state',
          sub: s.id,
          state: {
            phase: done ? 'done' : 'cache',
            relaysAsked: done ? 0 : 6,
            relaysAnswered: 0,
            zapEvidence: zapEvidenceOf(s.query),
            ...badgeStateOf(s.query),
            ...privateListState(s.query),
            ...unshownOf(s.query),
          },
        });
        if (!done)
          later(
            600,
            () =>
              subs.has(s.id) &&
              post({
                t: 'state',
                sub: s.id,
                state: {
                  phase: 'live',
                  zapEvidence: zapEvidenceOf(s.query),
                  ...badgeStateOf(s.query),
                  relaysAsked: 6,
                  relaysAnswered: 5,
                  lastArrival: world.notes[0]?.at,
                  ...privateListState(s.query),
                  ...unshownOf(s.query),
                },
              }),
          );
      } else if (msg.t === 'close') subs.delete(msg.sub);
      else if (msg.t === 'window') {
        const s = subs.get(msg.sub);
        if (!s) return;
        if (msg.anchor !== 'top' && 'at' in msg.anchor) {
          seekTime(s, msg.anchor.at, msg.before, msg.after, post);
          core.timelines();
          return;
        }
        s.timeRange = undefined;
        s.monthAnchor =
          msg.anchor !== 'top' && 'month' in msg.anchor ? msg.anchor.month : undefined;
        if (s.query.source === 'search') searchWindow(s, msg, core.now(), post);
        else {
          const key = timeKey(s.entries, msg.anchor, core.now());
          s.anchor = key;
          if (msg.anchor !== 'top' && 'month' in msg.anchor) s.returnKey = msg.anchor.returnKey;
          const found = msg.anchor === 'top' ? 0 : s.entries.findIndex((e) => e.key === key);
          const at = Math.max(0, found);
          s.live = msg.anchor === 'top' || found < 0;
          s.start = Math.max(0, at - (msg.retainAbove ? 6000 : msg.before));
          const tail =
            msg.anchor === 'top' && msg.headThrough
              ? s.entries.findIndex((entry) => entry.key === msg.headThrough) + 1
              : 0;
          s.end = Math.min(s.entries.length, Math.max(at + msg.after, tail));
        }
        s.windowed = true;
        s.ops = [];
        s.liveRange =
          msg.liveAbove && msg.anchor !== 'top' && s.query.source !== 'search'
            ? { before: msg.before, after: msg.after }
            : undefined;
        if (s.liveRange) return (liveWindow(s, post), core.timelines());
        if (s.live && s.fresh) (s.fresh = 0), post({ t: 'fresh', sub: s.id, count: 0 });
        const window = s.entries.slice(s.start, s.end);
        if (['profile', 'channel', 'relay'].includes(s.query.source) && s.start > 0 && s.entries[0])
          window.unshift(s.entries[0]);
        post({
          t: 'rows',
          sub: s.id,
          rows: window.map((e) => e.row()),
          atTop: s.start <= (['profile', 'channel', 'relay'].includes(s.query.source) ? 1 : 0),
          atBottom: s.end === s.entries.length,
        });
        core.timelines();
      } else if (msg.t === 'act') act.run(msg.req, msg.action);
    },
    dispose,
  };
}
