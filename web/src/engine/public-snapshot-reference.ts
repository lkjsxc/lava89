import type { NoteRow, Row } from './protocol.ts';

// Older snapshots lack reply/reference states: keep the source row, not unverified parent bodies.
function normalizeNote(row: NoteRow): NoteRow {
  const parent = row.replyTo;
  if (!parent) return row;
  const id = parent.id;
  if (!parent.state) return { ...row, replyTo: { id, state: 'loading' } };
  return row;
}
export function normalizeRow(row: Row): Row {
  if (row.kind === 'note') return normalizeNote(row);
  if (row.kind !== 'notification') return row;
  const ref = row.reference;
  const id = ref?.id;
  return {
    ...row,
    ...(row.note ? { note: normalizeNote(row.note) } : {}),
    ...(row.source ? { source: normalizeNote(row.source) } : {}),
    ...(id && ref && !ref.state ? { reference: { id, state: 'loading' } } : {}),
  };
}
