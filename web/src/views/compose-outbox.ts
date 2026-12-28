// At most 20 pending or failed drafts per composer, persisted independently of the input.
import type { SignerWait } from '../engine/extension-wait.ts';
import type { Delivery, Draft, Failure } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { loadViewState } from '../shared/view-state.ts';
import { draftHomeEntry, showRetainedHomeDraft } from './compose-outbox-home.ts';
import {
  announceDefaults,
  type ChannelDraft,
  draftAccount,
  outboxRow,
  releaseOutbox,
  retryOutboxDraft,
  retryTiming,
  startPostTiming,
  unwatch,
  type Watch,
} from './compose-outbox-state.ts';
import {
  beginPendingDraft,
  claimDraft,
  keepDraft,
  openOutbox,
  writeOutbox,
} from './compose-outbox-storage.ts';
import { followSignedNote } from './compose-outbox-watch.ts';
import {
  homeOwnsDraft,
  removeHomeDraft,
  showHomeDraft,
  watchHomeDraftOwner,
} from './home-drafts.ts';
import { ownPublished } from './own-published.ts';
import { postStatus } from './post-timing.ts';
import type { ViewEnv } from './registry.ts';
import { sendPhase } from './send-state.ts';

export type { ChannelDraft } from './compose-outbox-state.ts';
export function createChannelOutbox(
  env: ViewEnv,
  legacy: ChannelDraft[],
  changed: () => void,
  delivery: Watch['delivery'],
  edit: (draft: Draft) => boolean,
) {
  const currentBox = openOutbox(`${env.instance}:outbox`, legacy);
  const { id, drafts, busy, waiting, listeners, signers } = currentBox;
  const ownsView = (): boolean => loadViewState<{ id: string }>(currentBox.viewKey).id === id;
  const release = (): void => releaseOutbox(currentBox);
  const el = h('div', { class: 'outbox' });
  const notify = (item?: ChannelDraft, removed = false): void => {
    // A retired tab may still have an unsettled send; it must not recreate or overwrite a fresh tab.
    if (item && ownsView()) writeOutbox(currentBox, item, removed);
    for (const listener of listeners) listener.draw();
    release();
  };
  const delivered: Watch['delivery'] = (...args) => {
    for (const listener of listeners) listener.delivery(...args);
  };
  const remove = (item: ChannelDraft, persist = true): void => {
    signers.get(item)?.abort.abort();
    signers.delete(item);
    const index = drafts.indexOf(item);
    if (index >= 0) drafts.splice(index, 1);
    unwatch(item, currentBox);
    removeHomeDraft(item.homeKey);
    notify(persist ? item : undefined, true);
  };
  const discard = (item: ChannelDraft): void => {
    if (item.noteKey && item.notePhase !== 'refused' && currentBox.noteWatches.has(item)) {
      item.discarding = true;
      env.engine.noteOutbox?.discard(item.as, item.noteKey);
      if (!item.lost) return; // The engine answers for the rest.
    }
    remove(item);
  };
  const draw = (): void => {
    el.replaceChildren(
      ...drafts
        .filter((item) => !homeOwnsDraft(item.homeKey))
        .map((item) =>
          outboxRow(item, env, currentBox, {
            retry: () => retry(item),
            edit: () => {
              if (edit(item.draft)) remove(item);
            },
            discard: () => discard(item),
          }),
        ),
    );
    changed();
  };
  const signerOf = (item: ChannelDraft) => draftAccount(env, item)?.signer;
  const homeEntry = (item: ChannelDraft) =>
    draftHomeEntry(env, item, {
      retry: () => retry(item),
      discard: () => discard(item),
      sent: () => remove(item),
      release,
    });
  const update = (item: ChannelDraft): void => {
    showRetainedHomeDraft(item, homeEntry);
    notify(item);
  };
  const noteCallbacks = { remove, update, delivered };
  const retry = (item: ChannelDraft): void => retryOutboxDraft(item, currentBox, env, send, update);
  async function send(item: ChannelDraft): Promise<void> {
    if (busy.has(item) || item.noteKey) return;
    if (!item.draft.channel && !item.draft.longForm && env.engine.noteOutbox) {
      item.noteKey = item.signed ? crypto.randomUUID() : item.homeKey;
      if (ownsView() && !writeOutbox(currentBox, item)) {
        item.noteKey = undefined;
        item.error = { code: 'internal' };
        notify();
        return;
      }
    }
    busy.add(item);
    followSignedNote(item, currentBox, env, noteCallbacks);
    for (const [settled, old] of currentBox.watches)
      if (settled === item || !drafts.includes(settled))
        old.abort(), currentBox.watches.delete(settled);
    const watch = new AbortController();
    currentBox.watches.set(item, watch);
    currentBox.latest = item;
    item.signed = item.error = item.delivery = undefined;
    const pressed = performance.now();
    const timing = startPostTiming(item, signerOf(item));
    let sentMs: number | undefined;
    const signer =
      signerOf(item) === 'extension'
        ? {
            abort: new AbortController(),
            stage: undefined as SignerWait,
          }
        : undefined;
    if (signer) signers.set(item, signer);
    let entry = homeEntry(item);
    if (entry) showHomeDraft(entry);
    const asks =
      signerOf(item) === 'remote'
        ? setTimeout(() => {
            if (item.signed) return;
            waiting.add(item);
            if (entry) showHomeDraft((entry = { ...entry, waiting: true }));
            notify(item);
          }, 10000)
        : undefined;
    let final = false;
    const show = (relays: readonly Delivery[], settled: boolean, error?: Failure): void => {
      if (sentMs === undefined && relays.some((r) => r.state === 'ok'))
        sentMs = performance.now() - pressed;
      postStatus(timing, error?.code ?? sendPhase(!settled, item.signed, relays), item.signed);
      if (currentBox.latest === item && !watch.signal.aborted)
        delivered(item.draft, relays, settled, error, item.signed, sentMs, undefined, timing);
    };
    show([], false);
    notify(item);
    const r = await env.engine.act(
      { a: 'publish', as: item.as, what: { k: 'note', draft: item.draft, noteKey: item.noteKey } },
      {
        signerSignal: signer?.abort.signal,
        postTiming(stage) {
          timing[stage] = Date.now();
        },
        signerWait(stage) {
          if (!signer || !drafts.includes(item)) return;
          signer.stage = stage;
          if (entry)
            showHomeDraft(
              (entry = {
                ...entry,
                signerWait: stage,
                cancel: stage === 'approval' ? () => signer.abort.abort() : undefined,
              }),
            );
          notify(item);
        },
        signed(id) {
          clearTimeout(asks);
          item.signed = id;
          timing.id = id;
          timing.signedAt = Date.now();
          waiting.delete(item);
          signers.delete(item);
          if (entry)
            showHomeDraft(
              (entry = { ...entry, signed: id, signerWait: undefined, cancel: undefined }),
            );
          notify(item);
        },
        fallback() {
          announceDefaults(env);
        },
        deliverySignal: watch.signal,
        delivery: (relays) => {
          if (watch.signal.aborted) return;
          item.delivery = relays;
          if (!item.noteKey || !final || relays.some((r) => r.state === 'ok')) show(relays, final);
          if (final && relays.some((r) => r.state === 'ok')) {
            if (!item.draft.channel) ownPublished(item.as);
            remove(item);
          }
          if (drafts.includes(item)) notify(item);
        },
      },
    );
    clearTimeout(asks);
    busy.delete(item);
    waiting.delete(item);
    signers.delete(item);
    const durable = item.noteKey && item.signed;
    item.signed ??= r.id;
    final = true;
    if (!drafts.includes(item)) return release();
    if (durable && !r.ok) {
      item.notePhase ??= 'retrying';
      if (item.notePhase === 'sending') item.notePhase = 'retrying';
      item.delivery = r.delivery;
      if (currentBox.latest === item && item.notePhase !== 'refused') retryTiming(item, delivered);
      update(item);
      return;
    }
    if (item.noteKey && !durable && r.error?.code !== 'offline') {
      unwatch(item, currentBox);
      item.noteKey = undefined;
    }
    if (!item.draft.channel && (r.ok || r.delivery?.some((route) => route.state === 'ok')))
      ownPublished(item.as);
    if (r.ok) {
      show(r.delivery ?? [], true);
      remove(item);
    } else {
      item.delivery = r.delivery;
      item.error = r.error ?? { code: 'internal' };
      if (r.delivery?.length) show(r.delivery, true);
      else show([], true, item.error);
      update(item);
    }
  }
  const watch = { draw, delivery };
  listeners.add(watch);
  for (const item of drafts) {
    followSignedNote(item, currentBox, env, noteCallbacks);
    if (!busy.has(item)) showRetainedHomeDraft(item, homeEntry);
  }
  const offOwner = watchHomeDraftOwner(draw);
  return {
    el,
    draw,
    shownInHome: (draft: Draft) =>
      homeOwnsDraft(drafts.find((item) => item.draft === draft)?.homeKey),
    full: () => drafts.length >= 20,
    removeDraft(draft: Draft) {
      const item = drafts.find((item) => item.draft === draft);
      if (item) remove(item);
    },
    retain(draft: Draft) {
      const item = { as: env.engine.me(), draft, homeKey: crypto.randomUUID() };
      if (!keepDraft(currentBox, item)) return false;
      notify();
      return true;
    },
    publish(
      draft: Draft,
      saved?: () => void,
      click = Date.now(),
      homeKey: string = crypto.randomUUID(),
    ) {
      const item: ChannelDraft = { as: env.engine.me(), draft, homeKey, timing: { click } };
      const claim = claimDraft(currentBox, item);
      if (!claim) return false;
      if (claim === 'saved') drafts.push(item);
      saved?.();
      if (claim === 'saved')
        beginPendingDraft(
          currentBox,
          item,
          () => {
            const entry = homeEntry(item);
            if (entry) showHomeDraft(entry);
            notify();
          },
          () => void send(item),
          () => remove(item, false),
          () => {
            item.error = { code: 'internal' };
            update(item);
          },
        );
      return true;
    },
    dispose() {
      offOwner();
      listeners.delete(watch);
      release();
    },
  };
}
