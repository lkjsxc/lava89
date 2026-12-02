// A note's text as it was written, for Copy text and quoting: mentions by name, custom emoji by code.
import type { NoteRow } from '../engine/protocol.ts';
import { nameText } from './parts.ts';

export const fullText = (row: NoteRow): string =>
  row.segments
    .map((s) =>
      s.k === 'text'
        ? s.text
        : s.k === 'link'
          ? s.url
          : s.k === 'hashtag'
            ? `#${s.tag}`
            : s.k === 'mention'
              ? `@${nameText(s.name)}`
              : s.k === 'emoji'
                ? `:${s.code}:`
                : s.text,
    )
    .join('');
