// Fixed view-model answers for A1/A2. They never change the terminal note's counters.
import type { NoteRow, NotificationRow, Query } from '../protocol.ts';
import { mockAct } from './act-targets.ts';
import { byHandle, byPubkey, byRef, EMOJI, SELF } from './people.ts';
import { noteExcerpt } from './rows.ts';
import type { MNote, World } from './world.ts';

const MIN = 60000;
export function actNotifications(w: World, me: string): Omit<NotificationRow, 'kind' | 'key'>[] {
  const n = w.byId.get(w.tags.get('tiles') ?? '');
  if (!n) return [];
  const actor = byPubkey(me)?.author ?? SELF.author;
  const reaction = mockAct(w, n.id, actor, 7, me, { emoji: '⭐' });
  const repost = mockAct(w, n.id, actor, 6, me);
  const target = {
    id: n.id,
    excerpt: noteExcerpt(n),
    media: n.cw === undefined ? n.media.length : 0,
  };
  return [
    {
      type: 'reaction',
      actors: [
        byHandle('aoi').author,
        { ...byHandle('kenji').author, followed: true },
        byHandle('sakura').author,
      ],
      others: 2,
      at: w.base - 6 * MIN,
      unread: true,
      emoji: { emoji: ':otsu:', url: EMOJI.otsu },
      target: { ...target, act: reaction },
    },
    {
      type: 'reaction',
      actors: [byHandle('sam').author],
      others: 0,
      at: w.base - 7 * MIN,
      unread: true,
      emoji: { emoji: '+' },
      target: { ...target, act: repost },
    },
    {
      type: 'repost',
      actors: [byHandle('lena').author],
      others: 0,
      at: w.base - 9 * MIN,
      unread: true,
      pendingAct: { act: reaction, state: 'loading' },
    },
    {
      type: 'repost',
      actors: [byHandle('taro').author],
      pendingAct: { act: repost, state: 'missing' },
      others: 0,
      at: w.base - 10 * MIN,
      unread: true,
    },
  ];
}

export type ProfileAct = Pick<NoteRow, 'act' | 'actOn' | 'at'>;
export function profileAct(w: World, q: Query, n: MNote): ProfileAct | undefined {
  if (q.source !== 'profile' || (q.show !== 'reactions' && q.show !== 'reposts')) return;
  const person = byHandle('aoi');
  if ((q.pubkey ?? byRef(q.ref ?? '')?.author.pubkey) !== person.author.pubkey) return;
  const index = ['lint', 'restart', 'localfirst'].findIndex((tag) => w.tags.get(tag) === n.id);
  if (index < 0) return;
  const me = q.account ?? SELF.author.pubkey;
  const context =
    index === 1
      ? mockAct(w, n.id, byHandle('kenji').author, 7, me, { emoji: '⭐' })
      : index === 2
        ? mockAct(w, n.id, byHandle('lena').author, 6, me)
        : undefined;
  const eventKind = q.show === 'reactions' ? 7 : context ? 16 : 6;
  return {
    at: w.base - (index + 3) * MIN,
    act: mockAct(
      w,
      context?.id ?? n.id,
      person.author,
      eventKind,
      me,
      eventKind === 7 ? { emoji: '+' } : undefined,
    ),
    actOn: context,
  };
}
