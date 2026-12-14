// The one act row Notifications and Activity share (owner Post 258132, 2026-12-14: Activity follows the newer
// Notifications drawing): a type mark at the tile's edge, up to three faces, one name and a count, the words, the
// newest act's time and that act's own controls; then what the act is about, drawn as the timeline draws it.
import type { Author, NoteRow } from '../engine/protocol.ts';
import { type Child, h } from '../shared/h.ts';
import { icon } from '../shared/icons.ts';
import { reactionLabel } from '../shared/reactions.ts';
import { renderNote } from './note.ts';
import type { NoteImageQueue } from './note-image-queue.ts';
import { emojiImg, faceButton, unicodeEmoji } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { type MomentTarget, momentTime } from './their-home.ts';

const ICONS = {
  reaction: 'heart',
  repost: 'repost',
  zap: 'zap',
  reply: 'reply',
  quote: 'quote',
  mention: 'user',
} as const;
type Emoji = {
  readonly emoji: string;
  readonly url?: string;
  readonly address?: string;
  readonly set?: string;
};

/** The reaction's own emoji, else the act's icon. */
export function actMark(type: keyof typeof ICONS, emoji?: Emoji): Child {
  if (type !== 'reaction' || !emoji) return icon(ICONS[type]);
  return emoji.url && emoji.emoji.startsWith(':')
    ? emojiImg(emoji.emoji, emoji.url, true, emoji)
    : unicodeEmoji(reactionLabel(emoji.emoji), true);
}

/** What an act is about, in full: the timeline's own note, edge to edge under the sentence. */
export function sourceNote(
  note: NoteRow,
  env: ViewEnv,
  lazyReferences?: boolean,
  queueImage?: NoteImageQueue,
): HTMLElement {
  return h(
    'div',
    { class: 'nsrc', 'data-source': note.id },
    renderNote(note, env, false, { lazyReferences, queueImage }),
  );
}

export function actFrame(
  o: {
    readonly className: string;
    readonly type: string;
    readonly mark: Child;
    readonly actors: readonly Author[];
    /** The names and the words after them. */
    readonly who: readonly Child[];
    /** The whole sentence, for the title. */
    readonly said: string;
    readonly moment: MomentTarget;
    readonly latest: boolean;
    readonly controls: Child;
    readonly comment?: string;
    readonly source: HTMLElement | null;
    readonly data?: Record<string, string | number>;
  },
  env: ViewEnv,
): HTMLElement {
  const data = Object.fromEntries(Object.entries(o.data ?? {}).map(([k, v]) => [`data-${k}`, v]));
  return h(
    'div',
    { class: o.className, 'data-type': o.type, 'data-link-hint': '', ...data },
    h('span', { class: `nmark k-${o.type}` }, o.mark),
    h(
      'div',
      { class: 'nmain' },
      h(
        'div',
        { class: 'nfaces' },
        o.actors.slice(0, 3).map((a) => faceButton(a, env, 'av sm')),
        h('div', { class: 'nwho', title: o.said }, o.who),
        momentTime(o.moment, env, { latest: o.latest }),
        o.controls,
      ),
      o.comment ? h('div', { class: 'text' }, o.comment) : null,
    ),
    o.source,
  );
}
