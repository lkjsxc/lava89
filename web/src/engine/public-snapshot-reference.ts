import type { LinkPreview, NoteRow, Row } from './protocol.ts';

// Older snapshots lack reply/reference states: keep the source row, not unverified parent bodies.
function normalizeNote(row: NoteRow): NoteRow {
  // Do not trust an old un-reconciled context tree from disk.
  const { eventContext: _, eventContextRoot: _root, replyCapability, ...shallow } = row;
  const safeCapability = replyCapability?.mode === 'comment' ? undefined : replyCapability;
  row = safeCapability ? { ...shallow, replyCapability: safeCapability } : shallow;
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

// Live nested context, write capability and externally checked previews need fresh evidence.
export function snapshotReferenceValue(key: string, value: unknown): unknown {
  if (key === 'eventContext' || key === 'eventContextRoot') return undefined;
  if (
    key === 'replyCapability' &&
    value &&
    typeof value === 'object' &&
    'mode' in value &&
    value.mode === 'comment'
  )
    return undefined;
  if (key === 'previews' && Array.isArray(value))
    return (value as LinkPreview[]).filter((card) => !card.post);
  return value;
}
