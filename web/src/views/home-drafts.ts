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
  /** An extension or remote signer, which may be waiting on the reader. */
  readonly asks?: Asking;
  composerVisible(): boolean;
  retry(): void;
  discard(): void;
  release(): void;
  signed?: string;
  failure?: Failure;
  phase?: 'refused' | 'retrying';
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
export const refreshHomeDraft = (): void => {
  for (const watch of watches.values()) watch();
};
const retryOwner = (): ViewEnv | undefined => [...watches.keys()].find((env) => env.visible.get());

export function showHomeDraft(candidate: HomeDraft): void {
  if (!entries.has(candidate.key) && entries.size >= 64) {
    const failed = [...entries.values()].find((entry) => entry.failure || entry.phase);
    if (!failed) return;
    entries.delete(failed.key);
    failed.release();
  }
  entries.set(candidate.key, candidate);
  refreshHomeDraft();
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
  return draft?.author.pubkey === account && (draft.failure || draft.phase === 'refused')
    ? draft
    : undefined;
}

function recovery(entry: HomeDraft, env: ViewEnv, actions: boolean): HTMLElement | null {
  const { failure, phase } = entry;
  const state = phase === 'retrying' && (entry.canRetry || !actions) ? 'unconfirmed' : phase;
  const words = state
    ? sendWords(state, [], undefined, undefined, entry.attempts)
    : failure && failureText(failure);
  if (!words) return null;
  return h(
    'div',
    { class: 'cresult post-recovery', 'data-phase': phase ?? 'failed' },
    h(
      'span',
      { class: state ? sendClass(state) : 'error', 'aria-live': actions ? 'polite' : null },
      words,
    ),
    actions
      ? draftButtons(
          false,
          entry.canRetry
            ? () => {
                if (able(env)) entry.retry();
              }
            : undefined,
          failure || phase === 'refused'
            ? () => env.open('compose', { fromHomeDraft: entry.key })
            : undefined,
          entry.discard,
        )
      : null,
  );
}

// From Post until the verified note takes its place, the draft carries the Sending mark a signed note carries, however
// long signing takes: extension stages name what is happening after one second, remote signers after ten. `data-phase` and `data-event` stay for the checks.
function renderDraft(entry: HomeDraft, env: ViewEnv, actions: boolean): HTMLElement {
  const { asks, author, draft, failure, signed, waiting } = entry;
  const phase = entry.phase ?? (failure ? 'failed' : signed ? 'sending' : 'signing');
  const status = recovery(entry, env, actions);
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
        // The room of the action row the signed note will have, so that nothing below moves when it arrives.
        status ? null : h('div', { class: 'acts', 'aria-hidden': 'true' }),
        status,
      ),
    ),
  );
}

export function mountHomeDrafts(env: ViewEnv) {
  const el = h('div');
  let current: { entry: HomeDraft; actions: boolean }[] = [];
  // At most one recovery section per visible signed draft, attached to its existing note.
  const attached = new Map<string, { entry: HomeDraft; node: HTMLElement; actions: boolean }>();
  return {
    el,
    visible: () => current.length > 0,
    count: () => current.filter(({ entry }) => !entry.signed).length,
    draw(rows: readonly Row[], node?: (key: string) => HTMLElement | undefined) {
      const account = env.engine.me();
      const owns = retryOwner() === env;
      const next: typeof current = [];
      const found = new Set<string>();
      for (const entry of [...entries.values()].reverse()) {
        if (entry.author.pubkey !== account) continue;
        const actions = owns && !entry.composerVisible();
        const row = entry.signed && rows.find((candidate) => candidate.key === entry.signed);
        if (!row) {
          next.push({ entry, actions });
          continue;
        }
        if (!actions || (!entry.phase && !entry.failure)) continue;
        const target = node?.(row.key)?.querySelector(':scope > .nrow > .nmain');
        if (!target) continue;
        found.add(entry.key);
        const prior = attached.get(entry.key);
        if (
          prior?.entry === entry &&
          prior.node.parentElement === target &&
          prior.actions === actions
        )
          continue;
        prior?.node.remove();
        const status = recovery(entry, env, actions);
        if (status) {
          target.append(status);
          attached.set(entry.key, { entry, node: status, actions });
        }
      }
      for (const [key, status] of attached) {
        if (found.has(key)) continue;
        status.node.remove();
        attached.delete(key);
      }
      if (
        next.length === current.length &&
        next.every(
          ({ entry, actions }, i) => entry === current[i]?.entry && actions === current[i]?.actions,
        )
      )
        return;
      current = next;
      el.replaceChildren(...next.map(({ entry, actions }) => renderDraft(entry, env, actions)));
    },
    watch(watch: () => void) {
      watches.set(env, watch);
      const off = env.visible.subscribe(refreshHomeDraft);
      return () => {
        off();
        watches.delete(env);
        refreshHomeDraft();
      };
    },
  };
}
