import type { NoteRow } from '../engine/protocol.ts';

export const isNappletPost = (row: NoteRow): boolean =>
  row.eventKind === 5129 || row.eventKind === 15129 || row.eventKind === 35129;

export const canReplyTo = (row: NoteRow): boolean =>
  row.replyCapability
    ? row.replyCapability.mode !== 'unavailable'
    : row.eventKind === undefined || isNappletPost(row);

export const commentTargetOf = (row: NoteRow) =>
  row.replyCapability?.mode === 'comment' ? row.replyCapability.target : undefined;
