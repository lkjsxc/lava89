import { observeImages } from '../shared/media-observation.ts';
import { learnPerson, learnRows } from '../shared/people.ts';
import { createSignal } from '../shared/signal.ts';
import { offerSound } from '../shared/sounds.ts';
import { supportsActionWindows } from './action-window-types.ts';
import { accountAct } from './client-account-act.ts';
import { removedAccount, watchAccountPeople } from './client-account-people.ts';
import { createActionRequests } from './client-actions.ts';
import { createActivity } from './client-activity.ts';
import type { AccountState, Accounts, Engine, SubHandlers } from './client-api.ts';
import { createArticleClient, createStatsClient } from './client-articles.ts';
import { createAvatarClient } from './client-avatars.ts';
import { createCheckClient } from './client-check.ts';
import { createDeliveryWatches } from './client-delivery.ts';
import { createDmClient } from './client-dm.ts';
import { createEmojiHistory } from './client-emoji.ts';
import { createExtensionClient } from './client-extension.ts';
import { createFollowCare } from './client-follow-care.ts';
import { pageHint } from './client-hint.ts';
import { createNappletClient } from './client-napplets.ts';
import { createNoteOutbox } from './client-note-outbox.ts';
import { createPrivateListClient } from './client-private-lists.ts';
import { revealScopes } from './client-reveal.ts';
import { createSignerAuthClient } from './client-signer-auth.ts';
import { createStorageClient } from './client-storage.ts';
import { createSyncClient } from './client-sync.ts';
import type { Transport } from './client-transport.ts';
import { createTrending } from './client-trending.ts';
import { createWalletClient } from './client-wallet.ts';
import { createZapClient } from './client-zaps.ts';
import { writingHasPriority } from './dm-watch.ts';

export type * from './client-api.ts';
export {
  deleteMedia,
  inspectMediaDelete,
  type MediaDeleteEligibility,
  mediaDeleteCapability,
} from './client-media-delete.ts';
export { type Transport, workerTransport } from './client-transport.ts';

const IDLE_MS = 180_000;
export function createEngine(transport: Transport): Engine {
  const post = transport.post.bind(transport);
  const extension = createExtensionClient(post);
  const dm = createDmClient(transport, extension.orchestrator);
  const signerAuth = createSignerAuthClient(transport);
  const [zaps, storage] = [createZapClient(transport), createStorageClient(transport)];
  const check = createCheckClient(transport);
  const [noteOutbox, avatars] = [createNoteOutbox(transport), createAvatarClient(transport)];
  const offImages = observeImages((observation) => post({ t: 'media.observed', observation }));
  for (const x of [storage, avatars, check]) x.visible(document.visibilityState !== 'hidden');
  const subs = new Map<string, SubHandlers>(); // bound: open subscriptions (one per mounted list)
  const privateRows = new Set<string>(); // Excludes private-derived author hints.
  const owners = new Map<string, HTMLElement>(); // bound: open subscriptions
  const visible = new Set<string>(); // bound: as `subs`
  const finite = createStatsClient(transport, () => extension.stats());
  const [articles, napplets] = [createArticleClient(transport), createNappletClient(transport)];
  const [emojiHistory, activity] = [createEmojiHistory(transport), createActivity(transport)];
  const sync = createSyncClient(transport, extension.orchestrator);
  const accounts = createSignal<Accounts>({ accounts: [] });
  const trending = createTrending(transport, () => accounts.get().active);
  const wallet = createWalletClient(transport, accounts);
  const accountState = createSignal<AccountState>({ phase: 'loading' });
  const status = createSignal({ connected: 0, wanted: 0, offline: false });
  const info = createSignal<{ engine: string; version: number } | null>(null);
  let serial = 0;
  let idle = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let hintQueued = false;
  const hint = (): void => {
    if (hintQueued) return;
    hintQueued = true;
    queueMicrotask(() => {
      hintQueued = false;
      post({ t: 'hint', hint: pageHint({ visible, owners, watches: deliveries.ids(), idle }) });
    });
  };
  const deliveries = createDeliveryWatches(hint);
  const actions = createActionRequests(
    transport,
    () => `r${++serial}`,
    (req, watch) => deliveries.add(req, watch),
    (req, reply) => extension.cancel(req, undefined, reply),
    () => supportsActionWindows(info.get()),
  );
  const lists = createPrivateListClient(dm.access, post, actions.wantsMuteCrypt);
  const active = (): void => {
    idle = false;
    hint();
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => ((idle = true), hint()), IDLE_MS);
  };
  const resumed = (): void => {
    for (const resource of [storage, avatars, check])
      resource.visible(document.visibilityState !== 'hidden');
    if (document.visibilityState !== 'hidden') dm.flushers.resume(info.get()?.version ?? 0);
    else lists.hidden();
    hint();
  };
  const lifetime = new AbortController();
  const [{ signal }, followCare] = [lifetime, createFollowCare(transport, lifetime.signal)];
  document.addEventListener('visibilitychange', resumed, { signal });
  window.addEventListener('pageshow', resumed, { signal });
  actions.lifecycle(signal);
  window.addEventListener('pagehide', extension.reset, { signal });
  document.addEventListener('focusin', hint, { signal });
  const inputOptions = { passive: true, capture: true, signal };
  window.addEventListener('pointerdown', active, inputOptions);
  window.addEventListener('keydown', active, inputOptions);
  active();
  const offPeople = watchAccountPeople(accounts);
  transport.listen((msg) => {
    if (
      check.receive(msg) ||
      followCare.receive(msg) ||
      emojiHistory.receive(msg) ||
      wallet.receive(msg) ||
      activity.receive(msg) ||
      trending.receive(msg) ||
      sync.receive(msg) ||
      avatars.receive(msg) ||
      noteOutbox.receive(msg) ||
      storage.receive(msg) ||
      signerAuth.receive(msg) ||
      extension.receive(msg, actions.wantsSign, actions.signerContext)
    )
      return;
    if (msg.t === 'sound.live') {
      if (document.visibilityState !== 'visible') return;
      if (accounts.get().active && msg.accounts.includes(accounts.get().active ?? ''))
        offerSound('pop');
      if (msg.note) for (const sub of visible) subs.get(sub)?.live?.(msg.id);
    } else if (msg.t === 'cache.policy') {
      if (subs.has(msg.sub)) {
        if (msg.allow) privateRows.delete(msg.sub);
        else privateRows.add(msg.sub);
      }
    } else if (msg.t === 'rows') {
      if (!privateRows.has(msg.sub)) learnRows(msg.rows);
      subs.get(msg.sub)?.rows(msg.rows, msg.atTop, msg.atBottom);
    } else if (msg.t === 'timeline') subs.get(msg.sub)?.timeline?.(msg.timeline);
    else if (msg.t === 'timeWindow') subs.get(msg.sub)?.timeWindow?.(msg);
    else if (msg.t === 'patch') {
      for (const op of privateRows.has(msg.sub) ? [] : msg.ops) {
        if (op.op === 'update') learnRows([op.row]);
        else if (op.op === 'insert') learnRows(op.rows);
      }
      subs.get(msg.sub)?.patch(msg.ops);
    } else if (msg.t === 'fresh') subs.get(msg.sub)?.fresh?.(msg.count, msg.ownHead === true);
    else if (msg.t === 'state') subs.get(msg.sub)?.state?.(msg.state);
    else if (msg.t === 'action.window') actions.windowUpdate(msg);
    else if (msg.t === 'progress') actions.progress(msg);
    else if (msg.t === 'publish.signed') actions.signed(msg);
    else if (msg.t === 'publish.fallback') actions.fallback(msg.req);
    else if (msg.t === 'delivery') {
      actions.delivery(msg);
      deliveries.receive(msg);
    } else if (msg.t === 'result') {
      actions.result(msg);
      deliveries.result(msg);
    } else if (msg.t === 'accounts') {
      if (removedAccount(accounts.get(), msg.accounts)) avatars.reset();
      dm.access.accounts(msg.accounts);
      const next = {
        accounts: msg.accounts.map((a) => ({ ...a, author: learnPerson(a.author) })),
        active: msg.active,
      };
      if (JSON.stringify(accounts.get()) !== JSON.stringify(next)) accounts.set(next);
      if (accountState.get().phase !== 'ready') accountState.set({ phase: 'ready' });
    } else if (msg.t === 'status')
      status.set({ connected: msg.connected, wanted: msg.wanted, offline: msg.offline });
    else if (msg.t === 'reconnect') {
      accountState.set({ phase: 'loading' });
      wallet.reconnect();
      dm.flushers.suspend();
      lists.hidden();
    } else if (msg.t === 'ready') {
      if (msg.accountError) accountState.set({ phase: 'failed', error: { code: 'internal' } });
      dm.flushers.ready(msg.version);
      wallet.ready();
      info.set({ engine: msg.engine, version: msg.version });
    } else if (msg.t === 'stats') finite.receive(msg);
    else if (msg.t === 'article.preview') articles.receive(msg);
    else if (msg.t === 'napplet.artifact' || msg.t === 'napplet.artifact.progress')
      napplets.receive(msg);
    else if (msg.t === 'dm') dm.receive(msg);
    else if (msg.t === 'zap.quote' || msg.t === 'zap.receipts') zaps.receive(msg);
    else if (msg.t === 'dm.flush') dm.flushers.receive(msg);
    else if (msg.t === 'crypt.cancel') lists.cancel(msg.req), dm.access.cancel(msg.req);
    else if (msg.t === 'crypt') {
      if (msg.context) void lists.crypt(msg);
      else void dm.access.crypt(msg, () => writingHasPriority(actions.posting));
    }
  });
  return {
    posting: actions.posting,
    actionWindows: actions.windows,
    dm,
    signerAuth,
    storage,
    avatars,
    check,
    zaps,
    wallet,
    articles,
    emojiHistory,
    activity,
    followCare,
    trending,
    noteOutbox,
    napplets,
    sync,
    accounts,
    accountState,
    status,
    info,
    me: () => accounts.get().active ?? '',
    open(query, handlers, owner, options) {
      const id = `s${++serial}`;
      let reading: string | null | undefined;
      subs.set(id, handlers);
      if (owner) owners.set(id, owner);
      lists.open(id, query);
      post({
        t: 'open',
        sub: id,
        query,
        ...(options?.referenceViewport ? { referenceViewport: true } : {}),
        ...((options?.visible ?? !query.privateLists) ? {} : { visible: false }),
      });
      return {
        id,
        near: (ids) => {
          if ((info.get()?.version ?? 0) >= 5) post({ t: 'preview', sub: id, ids });
        },
        references: (ids) => {
          if (subs.has(id)) post({ t: 'references', sub: id, ids });
        },
        reading: (key) => {
          if (!subs.has(id) || (info.get()?.version ?? 0) < 9 || key === reading) return;
          post({ t: 'reading', sub: id, key: (reading = key) });
        },
        retryHistory: () => void (subs.has(id) && post({ t: 'retryHistory', sub: id })),
        window: (anchor, before, after, liveAbove, headThrough) =>
          post({
            t: 'window',
            sub: id,
            anchor,
            before,
            after,
            ...(liveAbove ? { liveAbove: true } : {}),
            ...(headThrough ? { headThrough } : {}),
            ...(anchor !== 'top' &&
            !('at' in anchor) &&
            before > 0 &&
            !liveAbove &&
            (info.get()?.version ?? 0) >= 3
              ? { retainAbove: true }
              : {}),
          }),
        visible(on) {
          lists.visible(id, on);
          if (on === visible.has(id)) return;
          if (on) visible.add(id);
          else visible.delete(id);
          hint();
        },
        close() {
          if (!subs.delete(id)) return;
          privateRows.delete(id);
          lists.close(id);
          visible.delete(id);
          owners.delete(id);
          hint();
          post({ t: 'close', sub: id });
        },
      };
    },
    act: accountAct(actions.act, dm.flushers, () => info.get()?.version ?? 0),
    async reveal(from, key, on) {
      for (const sub of revealScopes(owners, visible, from))
        if ((await actions.act({ a: 'note.reveal', sub, key, reveal: on })).ok) return true;
      return false;
    },
    stats: finite.stats,
    configure: (config) => post({ t: 'configure', config }),
    dispose() {
      offImages();
      lifetime.abort();
      clearTimeout(idleTimer);
      offPeople();
      privateRows.clear();
      for (const client of [avatars, storage, check, noteOutbox]) client.dispose();
      for (const client of [articles, emojiHistory, activity, napplets]) client.dispose();
      trending.dispose();
      sync.cancel();
      for (const client of [signerAuth, lists]) client.dispose();
      extension.reset();
      for (const client of [dm, zaps, wallet, actions, deliveries]) client.dispose();
      transport.close();
    },
  };
}
