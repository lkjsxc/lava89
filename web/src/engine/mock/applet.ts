// Development fixtures for the applet read projection. No mock event is signed.
import type { AppletEventRow, Query } from '../protocol.ts';
import type { MNote } from './world.ts';

export function appletRow(note: MNote): AppletEventRow {
  const tags = note.segments.flatMap((segment) =>
    segment.k === 'hashtag' ? [['t', segment.tag.toLowerCase()]] : [],
  );
  return {
    key: note.id,
    kind: 'applet-event',
    ...(note.cw || note.hidden
      ? {}
      : {
          event: {
            id: note.id,
            pubkey: note.by.author.pubkey,
            created_at: Math.floor(note.at / 1000),
            kind: note.eventKind ?? (note.channel ? 42 : 1),
            tags,
            content: note.text,
            sig: '',
          },
        }),
  };
}

export function mockAppletMatch(read: NonNullable<Query['applet']>, note: MNote): boolean {
  const event = appletRow(note).event;
  if (event?.kind === undefined) return false;
  const filters = read.filters ?? (read.filter ? [read.filter] : []);
  return filters.some((filter) =>
    Object.entries(filter).every(([key, value]) => {
      if (key === 'limit') return true;
      if (key === 'ids') return Array.isArray(value) && value.includes(event.id);
      if (key === 'authors') return Array.isArray(value) && value.includes(event.pubkey);
      if (key === 'kinds') return Array.isArray(value) && value.includes(event.kind);
      if (key === 'since') return typeof value === 'number' && event.created_at >= value;
      if (key === 'until') return typeof value === 'number' && event.created_at <= value;
      if (key === 'search') return typeof value === 'string' && event.content.includes(value);
      return (
        key.startsWith('#') &&
        Array.isArray(value) &&
        event.tags.some(([tag, item]) => tag === key.slice(1) && value.includes(item))
      );
    }),
  );
}
