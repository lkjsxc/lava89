import type { NoteRow } from '../engine/protocol.ts';

export const isNappletPost = (row: NoteRow): boolean =>
  row.eventKind === 5129 || row.eventKind === 15129 || row.eventKind === 35129;

export const canReplyTo = (row: NoteRow): boolean =>
  row.eventKind === undefined ||
  row.eventKind === 30023 ||
  row.eventKind === 1068 ||
  row.eventKind === 1111 ||
  // Only a confirmed zap with a named zapper carries its act.
  row.selfAct?.type === 'zap' ||
  isNappletPost(row);
