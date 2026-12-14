// Fixed view-model answers for A1/A2. They never change the terminal note's counters.
import type { NoteRow, NotificationRow, Query } from '../protocol.ts';
import { mockAct } from './act-targets.ts';
import { byHandle, byPubkey, byRef, EMOJI, SELF } from './people.ts';
import type { Entry } from './query.ts';
import { ME, noteExcerpt, noteRow } from './rows.ts';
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
    // A repost of the reader's reaction, with the exact context a Notifications row gets from the engine: the reaction
    // itself (its own act), then where the view's depth ends, a cut to the note it is on.
    {
      type: 'repost',
      actors: [byHandle('yuki').author],
      others: 0,
      at: w.base - 9.5 * MIN,
      unread: true,
      acts: [mockAct(w, reaction.id, byHandle('yuki').author, 6, me)],
      eventContext: [
        {
          id: reaction.id,
          relation: 'repost',
          state: 'ok',
          note: {
            ...noteRow(w, n, { me: me || ME }),
            id: reaction.id,
            key: reaction.id,
            author: actor,
            eventKind: 7,
            segments: [],
            media: [],
            quotes: [],
            at: w.base - 30 * MIN,
            selfAct: reaction,
            eventContext: [{ id: n.id, relation: 'reaction', state: 'cut' }],
          },
        },
      ],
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
      w.base - (index + 3) * MIN,
    ),
    actOn: context,
  };
}

// A profile's All lists every event its person signed, so a reaction or a repost is a row of its own (the Worker's
// query.rs), drawn as the act with the exact note it is on under it (event_context.rs, feed depth 2). These rows
// mirror that output for aoi: one reaction and one repost, each on a note with a picture.
/** The nested note as the Worker shapes it: no legacy quotes, reply line or repost line inside the bounded tree. */
const nested = (w: World, n: MNote, me: string): NoteRow => ({
  ...noteRow(w, n, { me, reposts: false, embedded: true }),
  quotes: [],
  replyTo: undefined,
  repostedBy: undefined,
});

export function withProfileActs(w: World, q: Query, me: string, notes: Entry[]): Entry[] {
  const person = byHandle('aoi').author;
  if (q.source !== 'profile' || q.show !== 'all') return notes;
  if ((q.pubkey ?? byRef(q.ref ?? '')?.author.pubkey) !== person.pubkey) return notes;
  const [liked, shared] = w.notes.filter(
    (n) =>
      n.media.length &&
      n.cw === undefined &&
      !n.re &&
      !n.hidden &&
      !n.eventKind &&
      n.by.author.pubkey !== person.pubkey,
  );
  if (!liked || !shared) return notes;
  const acts = [
    { n: liked, kind: 7, relation: 'reaction', emoji: { emoji: '🔥' }, at: w.base - MIN / 2 },
    { n: shared, kind: 6, relation: 'repost', emoji: undefined, at: w.base - MIN },
  ] as const;
  const rows = acts.map(({ n, kind, relation, emoji, at }): Entry => {
    const act = mockAct(w, n.id, person, kind, me, emoji, at);
    const row: NoteRow = {
      ...nested(w, n, me),
      id: act.id,
      key: act.id,
      bech32: `note1${act.id.slice(0, 58)}`,
      author: person,
      at,
      eventKind: kind,
      segments: [],
      media: [],
      previews: undefined,
      selfAct: act,
      eventContext: [{ id: n.id, relation, state: 'ok', note: nested(w, n, me) }],
    };
    return { key: row.key, row: () => row };
  });
  return [...rows, ...notes];
}
