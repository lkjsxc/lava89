// Page-local presentation of the composer's durable outbox. Staged drafts never
// enter the verified event store, row cache, or subscription/reading anchors.
import type { SignerWait } from '../engine/extension-wait.ts';
import type { Author, Draft, Failure, Row } from '../engine/protocol.ts';
import { fullTime } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { able, failureText } from './can.ts';
import { draftBody, draftButtons } from './draft-row.ts';
import { faceButton, nameButton, nipMark } from './parts.ts';
import { draftLog, type PostTiming } from './post-timing.ts';
import type { ViewEnv } from './registry.ts';
import {
  type Asking,
  extensionWaitKey,
  sendClass,
  sendWords,
  signerCancel,
  waitKey,
} from './send-state.ts';

export type HomeDraft = {
  readonly key: string;
  readonly draft: Draft;
  readonly author: Author;
  readonly at: number;
  /** The outbox key the engine puts on the signed row while it is pending. */
  readonly noteKey?: string;
  /** An extension or remote signer, which may be waiting on the reader. */
  readonly asks?: Asking;
  /** The composer's trace of this send, read when the log is copied. */
  readonly timing?: PostTiming;
  retry(): void;
  discard(): void;
  release(): void;
  signed?: string;
  failure?: Failure;
  phase?: 'failed' | 'refused' | 'retrying';
  attempts?: number;
  canRetry?: boolean;
  waiting?: boolean;
  signerWait?: SignerWait;
  cancel?: () => void;
};

// At most 64 draft presentations per page. Eviction only affects the Home
// presentation. The composer still owns the persisted draft and its recovery.
const entries = new Map<string, HomeDraft>();
const watches = new Map<ViewEnv, () => void>(); // one per mounted Home
const composers = new Set<() => void>(); // one per mounted composer
const refreshHomeDraft = (): void => {
  for (const watch of watches.values()) watch();
};
const retryOwner = (account: string): ViewEnv | undefined =>
  [...watches.keys()].find((env) => env.visible.get() && env.engine.me() === account);

function refreshedProjection(): void {
  refreshHomeDraft();
  for (const draw of composers) draw();
}

export function watchHomeDraftOwner(draw: () => void): () => void {
  composers.add(draw);
  return () => void composers.delete(draw);
}

export function homeOwnsDraft(key: string | undefined): boolean {
  const entry = key ? entries.get(key) : undefined;
  return !!entry && !!retryOwner(entry.author.pubkey);
}

export function showHomeDraft(candidate: HomeDraft): void {
  const full = !entries.has(candidate.key) && entries.size >= 64;
  if (full) {
    const failed = [...entries.values()].find((entry) => entry.failure || entry.phase);
    if (!failed) return;
    entries.delete(failed.key);
    failed.release();
  }
  entries.set(candidate.key, candidate);
  if (full) refreshedProjection();
  else refreshHomeDraft();
}
export function hasHomeDraft(key: string | undefined): boolean {
  return key !== undefined && entries.has(key);
}
export function removeHomeDraft(key: string | undefined): void {
  const entry = key ? entries.get(key) : undefined;
  if (entry && entries.delete(entry.key)) {
    entry.release();
    refreshHomeDraft();
  }
}
export function homeDraftForEdit(key: string | undefined, account: string): HomeDraft | undefined {
  const draft = key ? entries.get(key) : undefined;
  return draft?.author.pubkey === account &&
    (draft.failure || draft.phase === 'failed' || draft.phase === 'refused')
    ? draft
    : undefined;
}

function recovery(entry: HomeDraft, env: ViewEnv): HTMLElement | null {
  const { failure, phase } = entry;
  const state = phase === 'retrying' && entry.canRetry ? 'unconfirmed' : phase;
  const words = state
    ? sendWords(state, [], undefined, undefined, entry.attempts)
    : failure && failureText(failure);
  if (!words) return null;
  return h(
    'div',
    { class: 'cresult post-recovery', 'data-phase': phase ?? 'failed' },
    h('span', { class: state ? sendClass(state) : 'error', 'aria-live': 'polite' }, words),
    draftLog(env, entry.timing),
    draftButtons(
      false,
      entry.canRetry
        ? () => {
            if (able(env)) entry.retry();
          }
        : undefined,
      failure || phase === 'failed' || phase === 'refused'
        ? () => env.open('compose', { fromHomeDraft: entry.key })
        : undefined,
      entry.discard,
    ),
  );
}

// From Post until the verified note takes its place, the draft carries the Sending mark a signed note carries, however
// long signing takes: extension stages name what is happening after one second, remote signers after ten. `data-phase` and `data-event` stay for the checks.
function pendingActs(env: ViewEnv, timing: PostTiming | undefined): HTMLElement {
  const log = draftLog(env, timing);
  return h('div', { class: 'acts', 'aria-hidden': log ? null : 'true' }, log);
}

function renderDraft(entry: HomeDraft, env: ViewEnv): HTMLElement {
  const { asks, author, draft, failure, signed, waiting } = entry;
  const phase = entry.phase ?? (failure ? 'failed' : signed ? 'sending' : 'signing');
  const status = recovery(entry, env);
  return h(
    'article',
    {
      class: `note home-draft ${status ? 'cdraft' : 'pending'}`,
      'data-draft': entry.key,
      'data-phase': phase,
      'data-event': signed ?? null,
      'data-signer-wait': entry.signerWait ?? null,
    },
    h(
      'div',
      { class: 'nrow' },
      faceButton(author, env),
      h(
        'div',
        { class: 'nmain' },
        h(
          'div',
          { class: 'nhead' },
          nameButton(author, env),
          nipMark(author),
          h(
            'time',
            { title: fullTime(entry.at), 'aria-live': 'polite' },
            status
              ? ''
              : t(
                  (!signed && asks === 'extension' && extensionWaitKey(entry.signerWait)) ||
                    (!signed && waiting && waitKey(asks)) ||
                    (signed ? 'note.sending' : 'note.posting'),
                ),
          ),
          !status && !signed && entry.cancel ? signerCancel('compose.cancel', entry.cancel) : null,
        ),
        h('div', { class: 'content' }, draftBody(draft, env)),
        // The room of the action row the signed note will have, so that nothing below moves when it arrives; until then
        // it holds the send log, as the composer's pending row does.
        status ? null : pendingActs(env, entry.timing),
        status,
      ),
    ),
  );
}

export function mountHomeDrafts(env: ViewEnv) {
  const el = h('div');
  let current: HomeDraft[] = [];
  // At most one recovery section per visible signed draft, attached to its existing note.
  const attached = new Map<string, { entry: HomeDraft; node: HTMLElement }>();
  let concealed = new Set<HTMLElement>(); // Pending verified rows are bounded by the retained drafts.
  return {
    el,
    visible: () => current.length > 0,
    count: () => current.filter((entry) => !entry.signed).length,
    draw(rows: readonly Row[], node?: (key: string) => HTMLElement | undefined) {
      const account = env.engine.me();
      const owns = retryOwner(account) === env;
      const next: typeof current = [];
      const found = new Set<string>();
      const hidden = new Set<HTMLElement>();
      for (const entry of [...entries.values()].reverse()) {
        if (entry.author.pubkey !== account) continue;
        const row = rows.find(
          (candidate) =>
            candidate.key === entry.signed ||
            (entry.noteKey !== undefined &&
              candidate.kind === 'note' &&
              candidate.noteKey === entry.noteKey),
        );
        if (!owns) {
          if (row && row.kind === 'note' && (row.pending || row.unconfirmed)) {
            const note = node?.(row.key);
            if (note) hidden.add(note);
          }
          continue;
        }
        if (!row) {
          next.push(entry);
          continue;
        }
        if (!entry.phase && !entry.failure) continue;
        const target = node?.(row.key)?.querySelector(':scope > .nrow > .nmain');
        if (!target) continue;
        found.add(entry.key);
        const prior = attached.get(entry.key);
        if (prior?.entry === entry && prior.node.parentElement === target) continue;
        prior?.node.remove();
        const status = recovery(entry, env);
        if (status) {
          target.append(status);
          attached.set(entry.key, { entry, node: status });
        }
      }
      for (const [key, status] of attached) {
        if (found.has(key)) continue;
        status.node.remove();
        attached.delete(key);
      }
      for (const note of concealed) if (!hidden.has(note)) note.hidden = false;
      for (const note of hidden) note.hidden = true;
      concealed = hidden;
      if (next.length === current.length && next.every((entry, i) => entry === current[i])) return;
      current = next;
      el.replaceChildren(...next.map((entry) => renderDraft(entry, env)));
    },
    watch(watch: () => void) {
      watches.set(env, watch);
      const off = env.visible.subscribe(refreshedProjection);
      let account = env.engine.me();
      const offAccount = env.engine.accounts.subscribe(() => {
        const next = env.engine.me();
        if (next === account) return;
        account = next;
        refreshedProjection();
      });
      refreshedProjection();
      return () => {
        off();
        offAccount();
        watches.delete(env);
        refreshedProjection();
      };
    },
  };
}
