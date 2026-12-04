import { type ChannelDraft, canRetryDraft, draftAccount } from './compose-outbox-state.ts';
import { type HomeDraft, showHomeDraft } from './home-drafts.ts';
import type { ViewEnv } from './registry.ts';
import { asking } from './send-state.ts';

export function draftHomeEntry(
  env: ViewEnv,
  item: ChannelDraft,
  retry: () => void,
  discard: () => void,
  release: () => void,
  composerVisible: () => boolean,
): HomeDraft | undefined {
  const account = draftAccount(env, item);
  if (item.draft.channel || !account) return;
  return {
    key: (item.homeKey ??= crypto.randomUUID()),
    at: (item.homeAt ??= Date.now()),
    draft: item.draft,
    author: account.author,
    asks: asking(account.signer),
    retry,
    discard,
    release,
    composerVisible,
  };
}

export function showFailedHomeDraft(
  item: ChannelDraft,
  homeEntry: (item: ChannelDraft) => HomeDraft | undefined,
): void {
  const phase =
    item.notePhase === 'refused' || item.notePhase === 'retrying' ? item.notePhase : undefined;
  const failure = item.error;
  if (!phase && !failure) return;
  const entry = homeEntry(item);
  if (entry) {
    showHomeDraft({
      ...entry,
      signed: item.signed,
      phase,
      failure,
      attempts: item.attempts,
      canRetry: canRetryDraft(item),
    });
  }
}
