import type { SignerWait } from '../engine/extension-wait.ts';
import type { Delivery, Draft, Failure, NoteOutboxStatus } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { renamedKey } from '../shared/renamed-key.ts';
import { draftButtons, draftMedia, draftText } from './draft-row.ts';
import { hasHomeDraft } from './home-drafts.ts';
import { ownPublished } from './own-published.ts';
import { toast } from './parts.ts';
import { type PostTiming, postStatus, rememberSend } from './post-timing.ts';
import type { ViewEnv } from './registry.ts';
import {
  asking,
  extensionWaitKey,
  sendClass,
  sendPhase,
  sendWords,
  signerCancel,
  waitKey,
} from './send-state.ts';

export type ChannelDraft = {
  as: string;
  draft: Draft;
  error?: Failure;
  delivery?: readonly Delivery[];
  signed?: string;
  noteKey?: string;
  notePhase?: NoteOutboxStatus['phase'];
  retryReady?: boolean;
  attempts?: number;
  discarding?: boolean;
  homeKey?: string;
  homeAt?: number;
  timing?: PostTiming;
};
export type Watch = {
  draw(): void;
  delivery(
    draft: Draft,
    relays: readonly Delivery[],
    final: boolean,
    error?: Failure,
    id?: string,
    ms?: number,
    retrying?: number,
    timing?: PostTiming,
  ): void;
};
export type Box = {
  id: string;
  viewKey: string;
  drafts: ChannelDraft[];
  busy: Set<ChannelDraft>;
  /** Remote signers waiting ten seconds (bound: busy). */
  waiting: Set<ChannelDraft>;
  signers: Map<ChannelDraft, { abort: AbortController; stage: SignerWait }>;
  listeners: Set<Watch>;
  /** Each send follows its own late answers (bound: the drafts here, plus the latest once settled). */
  watches: Map<ChannelDraft, AbortController>;
  /** The send the composer's result line follows. */
  latest?: ChannelDraft;
  noteWatches: Map<ChannelDraft, () => void>;
  drawn: WeakMap<ChannelDraft, string>; // The row drawn before its id is durable; page memory.
};
// One entry per mounted composer or unsettled send; released when both are gone.
export const boxes = new Map<string, Box>();
export function releaseOutbox(box: Box): void {
  if (box.busy.size || box.listeners.size || box.drafts.some((item) => hasHomeDraft(item.homeKey)))
    return;
  for (const watch of box.noteWatches.values()) watch();
  box.noteWatches.clear();
  for (const watch of box.watches.values()) watch.abort();
  box.watches.clear();
  if (boxes.get(box.id) === box) boxes.delete(box.id);
}

let defaultNoticeShown = false;
export function announceDefaults(env: ViewEnv): void {
  if (defaultNoticeShown) return;
  defaultNoticeShown = true;
  try {
    const key = renamedKey(
      sessionStorage,
      'lkjstr:default-relays-notice',
      'lava89:default-relays-notice',
    );
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
  } catch {
    // Keep the notice once per document when storage is denied.
  }
  toast(env.layer, t('compose.defaultRelays'));
}

export const canRetryDraft = (item: ChannelDraft): boolean =>
  !item.noteKey || item.retryReady === true || item.notePhase === 'refused';

export function retryOutboxDraft(
  item: ChannelDraft,
  box: Box,
  env: ViewEnv,
  send: (item: ChannelDraft) => Promise<void>,
  update: (item: ChannelDraft) => void,
): void {
  if (!box.drafts.includes(item) || box.busy.has(item) || !canRetryDraft(item)) return;
  if (item.noteKey && item.retryReady) {
    if (item.notePhase !== 'refused') item.retryReady = false;
    env.engine.noteOutbox?.retry(item.as, item.noteKey);
    update(item);
  } else {
    item.noteKey = item.notePhase = item.retryReady = undefined;
    void send(item);
  }
}

export function outboxRow(
  item: ChannelDraft,
  env: ViewEnv,
  box: Box,
  actions: { retry(): void; edit(): void; discard(): void },
): HTMLElement {
  const pending = box.busy.has(item) || (!!item.noteKey && !item.signed);
  // The drawn row is this post signed: from then on it carries the progress, as after the id arrives.
  const signed = item.signed ?? (pending ? box.drawn.get(item) : undefined);
  const signer = !signed ? box.signers.get(item) : undefined;
  const who = signer
    ? extensionWaitKey(signer.stage)
    : box.waiting.has(item)
      ? waitKey(asking(draftAccount(env, item)?.signer))
      : undefined;
  const durable = item.noteKey && item.signed;
  const delivery = sendPhase(
    pending || (!!durable && item.notePhase !== undefined),
    signed,
    item.delivery,
  );
  const phase =
    delivery !== 'sent' && (item.notePhase === 'retrying' || item.notePhase === 'refused')
      ? item.notePhase
      : delivery;
  const canEdit = !durable || item.notePhase === 'refused' || item.notePhase === undefined;
  return h(
    'div',
    {
      class: 'cresult cdraft',
      'data-phase': phase,
      'data-event': signed ?? null,
      'data-signer-wait':
        who === 'signer.approve'
          ? 'approval'
          : who === 'signer.finding'
            ? 'finding'
            : signer
              ? 'pending'
              : null,
    },
    draftText(item.draft, env),
    ...draftMedia(item.draft),
    h(
      'div',
      { class: sendClass(phase) },
      h(
        'span',
        { 'aria-live': 'polite' },
        sendWords(
          phase === 'retrying' && item.retryReady ? 'unconfirmed' : phase,
          item.delivery,
          item.error,
          who,
          item.attempts,
        ),
      ),
      signer?.stage === 'approval'
        ? signerCancel('compose.cancel', () => signer.abort.abort())
        : null,
    ),
    signer
      ? null
      : draftButtons(
          pending && !durable,
          canRetryDraft(item) ? actions.retry : undefined,
          canEdit && (item.signed || !item.noteKey) ? actions.edit : undefined,
          actions.discard,
        ),
  );
}

export function followSignedNote(
  item: ChannelDraft,
  box: Box,
  env: ViewEnv,
  callbacks: {
    remove(item: ChannelDraft): void;
    update(item: ChannelDraft): void;
    delivered: Watch['delivery'];
  },
): void {
  const { remove, update, delivered } = callbacks;
  const noteKey = item.noteKey;
  box.drawn.delete(item); // A new send draws a new row.
  if (!noteKey || box.noteWatches.has(item)) return;
  const drawn = (id: string): void => {
    if (item.signed || box.drawn.get(item) === id) return;
    box.drawn.set(item, id), update(item);
  };
  const off = env.engine.noteOutbox?.watch(
    item.as,
    noteKey,
    (state) => {
      if (!state) {
        if (item.discarding) return remove(item);
        if (box.busy.has(item)) return;
        item.notePhase = item.retryReady = undefined;
        if (!item.signed) item.noteKey = undefined; // A reload can interrupt an unsigned draft.
        box.noteWatches.get(item)?.();
        box.noteWatches.delete(item);
        update(item);
        return;
      }
      item.signed = state.id;
      postStatus(item.timing, state.phase, state.id);
      if (state.phase === 'discarded') return remove(item);
      if (state.phase === 'sent') {
        ownPublished(item.as);
        if (box.latest === item || !box.latest)
          delivered(
            item.draft,
            state.delivery,
            true,
            undefined,
            state.id,
            undefined,
            undefined,
            item.timing,
          );
        return remove(item);
      }
      if (
        item.notePhase === state.phase &&
        item.retryReady === state.retryReady &&
        item.attempts === state.attempts &&
        (state.phase === 'sending' ||
          JSON.stringify(item.delivery) === JSON.stringify(state.delivery))
      )
        return;
      item.notePhase = state.phase;
      item.retryReady = state.retryReady;
      if (state.phase === 'refused' && !state.retryReady) {
        box.noteWatches.get(item)?.();
        box.noteWatches.delete(item);
      }
      item.attempts = state.attempts;
      if (state.phase !== 'sending') {
        item.delivery = state.delivery;
        if (box.latest === item || !box.latest)
          delivered(
            item.draft,
            state.delivery,
            true,
            undefined,
            state.id,
            undefined,
            state.phase === 'retrying' && !state.retryReady ? state.attempts : undefined,
            item.timing,
          );
      }
      update(item);
    },
    drawn,
  );
  if (off) box.noteWatches.set(item, off);
}
export const draftAccount = (env: ViewEnv, item: ChannelDraft) =>
  env.engine.accounts.get().accounts.find((a) => a.author.pubkey === item.as);

export function startPostTiming(item: ChannelDraft, signer?: string): PostTiming {
  const timing = (item.timing = item.timing?.status
    ? { click: Date.now() }
    : (item.timing ?? { click: Date.now() }));
  timing.signer = signer;
  postStatus(timing, 'signing');
  rememberSend(timing);
  return timing;
}

export function retryTiming(item: ChannelDraft, delivered: Watch['delivery']): void {
  postStatus(item.timing, 'retrying', item.signed);
  delivered(
    item.draft,
    item.delivery ?? [],
    true,
    undefined,
    item.signed,
    undefined,
    item.attempts ?? 1,
    item.timing,
  );
}
