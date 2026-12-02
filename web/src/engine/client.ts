import { observeImages } from '../shared/media-observation.ts';
import { learnPerson, learnRows } from '../shared/people.ts';
import { createSignal } from '../shared/signal.ts';
import { removedAccount, watchAccountPeople } from './client-account-people.ts';
import { createActionRequests } from './client-actions.ts';
import { createActivity } from './client-activity.ts';
import type { AccountState, Accounts, Engine, SubHandlers } from './client-api.ts';
import { createArticleClient, createStatsClient } from './client-articles.ts';
import { createAvatarClient } from './client-avatars.ts';
import { createDeliveryWatches } from './client-delivery.ts';
import { createDmClient } from './client-dm.ts';
import { createEmojiHistory } from './client-emoji.ts';
import { createExtensionClient } from './client-extension.ts';
import { createNappletClient } from './client-napplets.ts';
import { createNoteOutbox } from './client-note-outbox.ts';
import { createPrivateListClient } from './client-private-lists.ts';
import { removeAccountPush } from './client-push.ts';
import { createSignerAuthClient } from './client-signer-auth.ts';
import { createStorageClient } from './client-storage.ts';
import { createSyncClient } from './client-sync.ts';
import type { Transport } from './client-transport.ts';
import { createZapClient } from './client-zaps.ts';
import { writingHasPriority } from './dm-watch.ts';
import type { Hint } from './protocol.ts';

export type * from './client-api.ts';
export { type Transport, workerTransport } from './client-transport.ts';

const IDLE_MS = 180_000;
export function createEngine(transport: Transport): Engine {
  const extension = createExtensionClient((message) => transport.post(message));
  const dm = createDmClient(transport, extension.orchestrator);
  const signerAuth = createSignerAuthClient(transport);
  const zaps = createZapClient(transport);
  const storage = createStorageClient(transport);
  const noteOutbox = createNoteOutbox(transport);
  const avatars = createAvatarClient(transport);
  const offImages = observeImages((observation) =>
    transport.post({ t: 'media.observed', observation }),
  );
  for (const resource of [storage, avatars])
    resource.visible(document.visibilityState !== 'hidden');
  const lists = createPrivateListClient(dm.access, (message) => transport.post(message));
  const subs = new Map<string, SubHandlers>(); // bound: open subscriptions (one per mounted list)
  const privateRows = new Set<string>(); // Bound by owned subscriptions; excludes private-derived author hints.
  const owners = new Map<string, HTMLElement>(); // bound: open subscriptions
  const visible = new Set<string>(); // bound: as `subs`
  const finite = createStatsClient(transport, () => extension.stats());
  const articles = createArticleClient(transport);
  const napplets = createNappletClient(transport);
  const [emojiHistory, activity] = [createEmojiHistory(transport), createActivity(transport)];
  const sync = createSyncClient(transport);
  const accounts = createSignal<Accounts>({ accounts: [] });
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
      const net = (
        navigator as { connection?: { saveData?: boolean; effectiveType?: Hint['effectiveType'] } }
      ).connection;
      transport.post({
        t: 'hint',
        hint: {
          visibleSubs: [...visible],
          deliveryWatches: deliveries.ids(),
          focusedSub: [...visible].find((id) => owners.get(id)?.closest('.pane.cur')),
          pageHidden: document.visibilityState === 'hidden',
          idle,
          saveData: net?.saveData === true,
          effectiveType: net?.effectiveType,
          deviceMemory: (navigator as { deviceMemory?: number }).deviceMemory,
        },
      });
    });
  };
  const deliveries = createDeliveryWatches(hint);
  const actions = createActionRequests(
    transport,
    () => `r${++serial}`,
    (req, watch) => deliveries.add(req, watch),
    (req, reply) => extension.cancel(req, undefined, reply),
  );
  const active = (): void => {
    idle = false;
    hint();
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => ((idle = true), hint()), IDLE_MS);
  };
  const resumed = (): void => {
    for (const resource of [storage, avatars])
      resource.visible(document.visibilityState !== 'hidden');
    if (document.visibilityState !== 'hidden') dm.flushers.resume(info.get()?.version ?? 0);
    else lists.hidden();
    hint();
  };
  const lifetime = new AbortController();
  const { signal } = lifetime;
  document.addEventListener('visibilitychange', resumed, { signal });
  window.addEventListener('pageshow', resumed, { signal });
  window.addEventListener('pagehide', extension.reset, { signal });
  document.addEventListener('focusin', hint, { signal });
  const inputOptions = { passive: true, capture: true, signal };
  window.addEventListener('pointerdown', active, inputOptions);
  window.addEventListener('keydown', active, inputOptions);
  active();
  const offPeople = watchAccountPeople(accounts);
  transport.listen((msg) => {
    if (
      emojiHistory.receive(msg) ||
      activity.receive(msg) ||
      sync.receive(msg) ||
      avatars.receive(msg) ||
      noteOutbox.receive(msg) ||
      storage.receive(msg) ||
      signerAuth.receive(msg) ||
      extension.receive(msg, actions.wantsSign, actions.signerContext)
    )
      return;
    if (msg.t === 'cache.policy') {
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
      accounts.set({
        accounts: msg.accounts.map((a) => ({ ...a, author: learnPerson(a.author) })),
        active: msg.active,
      });
      accountState.set({ phase: 'ready' });
    } else if (msg.t === 'status')
      status.set({ connected: msg.connected, wanted: msg.wanted, offline: msg.offline });
    else if (msg.t === 'reconnect') {
      accountState.set({ phase: 'loading' });
      dm.flushers.suspend();
      lists.hidden();
    } else if (msg.t === 'ready') {
      if (msg.accountError) accountState.set({ phase: 'failed', error: { code: 'internal' } });
      dm.flushers.ready(msg.version);
      info.set({ engine: msg.engine, version: msg.version });
    } else if (msg.t === 'stats') finite.receive(msg);
    else if (msg.t === 'article.preview') articles.receive(msg);
    else if (msg.t === 'napplet.artifact') napplets.receive(msg);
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
    dm,
    signerAuth,
    storage,
    avatars,
    zaps,
    articles,
    emojiHistory,
    activity,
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
      transport.post({
        t: 'open',
        sub: id,
        query,
        ...((options?.visible ?? !query.privateLists) ? {} : { visible: false }),
      });
      return {
        id,
        near: (ids) => {
          if ((info.get()?.version ?? 0) >= 5) transport.post({ t: 'preview', sub: id, ids });
        },
        reading: (key) => {
          if (!subs.has(id) || (info.get()?.version ?? 0) < 9 || key === reading) return;
          transport.post({ t: 'reading', sub: id, key: (reading = key) });
        },
        window: (anchor, before, after, liveAbove, headThrough) =>
          transport.post({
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
          transport.post({ t: 'close', sub: id });
        },
      };
    },
    act: (action, watch) => {
      if (action.a === 'account.remove') return removeAccountPush(actions.act, action, watch);
      if (
        action.a !== 'account.lock' ||
        (info.get()?.version ?? 0) >= 8 ||
        !dm.flushers.has(action.pubkey)
      )
        return actions.act(action, watch);
      return dm.flushers
        .run(action.pubkey)
        .then((ok) =>
          ok
            ? actions.act(action, watch)
            : { t: 'result', req: 'private-lock', ok: false, error: { code: 'internal' } },
        );
    },
    async reveal(from, key, on) {
      let scope: [string, HTMLElement] | undefined;
      for (const [sub, owner] of owners) {
        if (visible.has(sub) && owner.contains(from) && (!scope || scope[1].contains(owner)))
          scope = [sub, owner];
      }
      return scope
        ? (await actions.act({ a: 'note.reveal', sub: scope[0], key, reveal: on })).ok
        : false;
    },
    stats: finite.stats,
    configure: (config) => transport.post({ t: 'configure', config }),
    dispose() {
      offImages();
      lifetime.abort();
      clearTimeout(idleTimer);
      offPeople();
      privateRows.clear();
      for (const client of [avatars, storage, noteOutbox, articles, emojiHistory, activity])
        client.dispose();
      napplets.dispose();
      sync.cancel();
      signerAuth.dispose();
      lists.dispose();
      extension.reset();
      dm.dispose();
      zaps.dispose();
      actions.dispose();
      deliveries.dispose();
      transport.close();
    },
  };
}
