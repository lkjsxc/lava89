import type { CommentTarget, Draft, Emoji, Mention, Uploaded } from '../engine/protocol.ts';
import type { Quoted, Ref } from './compose-context.ts';
import type { ChannelDraft } from './compose-outbox.ts';

export type ComposeState = {
  text?: string;
  /** An incoming system share takes priority during the visitor sign-in handoff. */
  shared?: true;
  outbox?: ChannelDraft[];
  fromHomeDraft?: string;
  replyTo?: string;
  commentTarget?: CommentTarget;
  replyOf?: Ref;
  quote?: string;
  quoteOf?: Quoted;
  /** Content warning: its reason ('' for none); absent when off. */
  cw?: string;
  title?: string;
  /** Custom emoji put into the text with the picker. */
  emoji?: readonly Emoji[];
  media?: Uploaded[];
  mentions?: Mention[];
};

export function setReplyTarget(
  state: ComposeState,
  reply?: { readonly id: string; readonly commentTarget?: CommentTarget },
): void {
  state.replyTo = reply?.id;
  state.replyOf = undefined;
  state.commentTarget = reply?.commentTarget;
}

export function composeDraft(
  state: ComposeState,
  text: string,
  media: Uploaded[],
  channel?: string,
): Draft {
  return {
    text,
    mentions: state.mentions,
    channel,
    replyTo: state.replyTo,
    commentTarget: state.commentTarget,
    quote: state.quote,
    cw: state.cw,
    media,
    emoji: (state.emoji ?? []).filter((e) => text.includes(`:${e.code}:`)),
  };
}

export function restoredDraft(state: ComposeState, draft: Draft): ComposeState {
  return {
    ...state,
    text: draft.text,
    replyTo: draft.replyTo,
    commentTarget: draft.commentTarget,
    quote: draft.quote,
    quoteOf: draft.quote && draft.quote === state.quote ? state.quoteOf : undefined,
    cw: draft.cw,
    emoji: [...(draft.emoji ?? [])],
    mentions: [...(draft.mentions ?? [])],
    media: [...(draft.media ?? [])],
  };
}
