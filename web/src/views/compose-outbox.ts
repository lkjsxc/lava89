// At most 20 pending or failed drafts per composer, persisted independently of the input.
import type { SignerWait } from '../engine/extension-wait.ts';
import type { Delivery, Draft, Failure } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { kv } from '../shared/storage.ts';
import { loadViewState } from '../shared/view-state.ts';
import { draftHomeEntry, showFailedHomeDraft } from './compose-outbox-home.ts';
import {
  announceDefaults,
  boxes,
  type ChannelDraft,
  draftAccount,
  followSignedNote,
  outboxRow,
  retryOutboxDraft,
  retryTiming,
  startPostTiming,
  type Watch,
} from './compose-outbox-state.ts';
import { hasHomeDraft, refreshHomeDraft, removeHomeDraft, showHomeDraft } from './home-drafts.ts';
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
  const key = `${env.instance}:outbox`;
  const saved = loadViewState<{ id: string; drafts: ChannelDraft[] }>(key);
  let box = saved.id ? boxes.get(saved.id) : undefined;
  if (!box) {
    box = {
      id: saved.id ?? crypto.randomUUID(),
      viewKey: key,
      drafts: saved.drafts ?? legacy,
      busy: new Set(),
      waiting: new Set(),
      signers: new Map(),
      listeners: new Set(),
      watches: new Map(),
      noteWatches: new Map(),
    };
    boxes.set(box.id, box);
  }
  box.viewKey = key;
  kv.set(`view:${key}`, { id: box.id, drafts: box.drafts });
  const currentBox = box;
  const { id, drafts, busy, waiting, listeners, signers } = currentBox;
  const composerVisible = (): boolean => [...listeners].some((listener) => listener.visible());
  const ownsView = (): boolean => loadViewState<{ id: string }>(currentBox.viewKey).id === id;
  const release = (): void => {
    if (busy.size || listeners.size || drafts.some((item) => hasHomeDraft(item.homeKey))) return;
    for (const watch of currentBox.noteWatches.values()) watch();
    currentBox.noteWatches.clear();
    for (const watch of currentBox.watches.values()) watch.abort();
    currentBox.watches.clear();
    if (boxes.get(id) === currentBox) boxes.delete(id);
  };
  const el = h('div', { class: 'outbox' });
  const notify = (): void => {
    // A retired tab may still have an unsettled send; it must not recreate or overwrite a fresh tab.
    if (ownsView()) kv.set(`view:${currentBox.viewKey}`, { id, drafts });
    for (const listener of listeners) listener.draw();
    release();
  };
  const delivered: Watch['delivery'] = (...args) => {
    for (const listener of listeners) listener.delivery(...args);
  };
  const remove = (item: ChannelDraft): void => {
    signers.get(item)?.abort.abort();
    signers.delete(item);
    const index = drafts.indexOf(item);
    if (index >= 0) drafts.splice(index, 1);
    currentBox.noteWatches.get(item)?.();
    currentBox.noteWatches.delete(item);
    removeHomeDraft(item.homeKey);
    notify();
  };
  const discard = (item: ChannelDraft): void => {
    if (item.noteKey && item.notePhase !== 'refused' && currentBox.noteWatches.has(item)) {
      item.discarding = true;
      env.engine.noteOutbox?.discard(item.noteKey);
    } else remove(item);
  };
  const draw = (): void => {
    el.replaceChildren(
      ...drafts.map((item) =>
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
    draftHomeEntry(
      env,
      item,
      () => retry(item),
      () => discard(item),
      release,
      composerVisible,
    );
  const update = (item: ChannelDraft): void => {
    showFailedHomeDraft(item, homeEntry);
    notify();
  };
  const noteCallbacks = { remove, update, delivered };
  const retry = (item: ChannelDraft): void => retryOutboxDraft(item, currentBox, env, send, update);
  async function send(item: ChannelDraft): Promise<void> {
    if (busy.has(item) || item.noteKey) return;
    if (!item.draft.channel && !item.draft.longForm && env.engine.noteOutbox) {
      item.noteKey = crypto.randomUUID();
      if (ownsView() && !kv.persist(`view:${currentBox.viewKey}`, { id, drafts })) {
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
            notify();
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
    notify();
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
          notify();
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
          notify();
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
          notify();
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
      currentBox.noteWatches.get(item)?.();
      currentBox.noteWatches.delete(item);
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
  const watch = { draw, delivery, visible: env.visible.get };
  listeners.add(watch);
  for (const item of drafts) {
    followSignedNote(item, currentBox, env, noteCallbacks);
    if (!busy.has(item)) showFailedHomeDraft(item, homeEntry);
  }
  const offVisible = env.visible.subscribe(refreshHomeDraft);
  queueMicrotask(draw);
  return {
    el,
    draw,
    full: () => drafts.length >= 20,
    removeDraft(draft: Draft) {
      const item = drafts.find((item) => item.draft === draft);
      if (item) remove(item);
    },
    retain(draft: Draft) {
      drafts.push({ as: env.engine.me(), draft });
      if (!kv.persist(`view:${key}`, { id, drafts })) {
        drafts.pop();
        return false;
      }
      notify();
      return true;
    },
    publish(draft: Draft, saved?: () => void, pressed = Date.now()) {
      const item: ChannelDraft = { as: env.engine.me(), draft, timing: { click: pressed } };
      drafts.push(item);
      if (!kv.persist(`view:${key}`, { id, drafts })) {
        drafts.pop();
        return false;
      }
      saved?.(); // Free the field before starting the action or redrawing its outbox.
      void send(item);
      return true;
    },
    dispose() {
      offVisible();
      listeners.delete(watch);
      refreshHomeDraft();
      release();
    },
  };
}
