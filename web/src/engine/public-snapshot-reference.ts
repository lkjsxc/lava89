import type { NoteRow, Row } from './protocol.ts';

// Older snapshots lack reply/reference states: keep the source row, not unverified parent bodies.
function normalizeNote(row: NoteRow): NoteRow {
  // Do not trust an old un-reconciled context tree from disk.
  const { eventContext: _, eventContextRoot: _root, ...shallow } = row;
  row = shallow;
  const parent = row.replyTo;
  if (!parent) return row;
  const id = parent.id;
  if (!parent.state) return { ...row, replyTo: { id, state: 'loading' } };
  return row;
}
export function normalizeRow(row: Row): Row {
  if (row.kind === 'note') return normalizeNote(row);
  if (row.kind !== 'notification') return row;
  const { eventContext: _, ...shallow } = row;
  const ref = row.reference;
  const id = ref?.id;
  return {
    ...shallow,
    ...(row.note ? { note: normalizeNote(row.note) } : {}),
    ...(row.source ? { source: normalizeNote(row.source) } : {}),
    ...(id && ref && !ref.state ? { reference: { id, state: 'loading' } } : {}),
  };
}
