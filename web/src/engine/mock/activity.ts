import type { ActivityQuery, FollowingActivityRow, ReactorRow, ToEngine } from '../protocol.ts';
import { mockAct } from './act-targets.ts';
import { activityWindow, indexActivity } from './activity-window.ts';
import type { Core } from './engine.ts';
import { mockNappletPicks } from './napplet-picks.ts';
import { byPubkey, PEOPLE } from './people.ts';
import { reposters } from './reposters.ts';
import { noteRow } from './rows.ts';
import { idOf, type MNote } from './world.ts';
import { mockZap } from './zap-acts.ts';

/** A note nobody has loaded: Activity and notifications keep its row and show the placeholder. */
export const MISSING_NOTE_ID = idOf(9999);

function actors(core: Core, note: MNote, query: ActivityQuery): ReactorRow[] {
  const rows: ReactorRow[] = [];
  const people = PEOPLE.filter((p) => p.author.pubkey !== note.by.author.pubkey);
  for (const [key, r] of note.reactions) {
    const emoji = r.emoji ?? key;
    const count = Math.min(r.count, people.length);
    const members = people.slice(0, count).map((p, i) => ({
      author: p.author,
      content: emoji,
      at: Math.max(note.at, core.now() - i * 60_000),
      count: 1,
    }));
    if (r.mine && query.account && byPubkey(query.account) && members.length)
      members[0] = { ...members[0]!, author: byPubkey(query.account)!.author };
    rows.push({
      kind: 'reactors',
      key: JSON.stringify([emoji, r.url ?? null]),
      emoji: {
        emoji,
        url: r.url,
        address: r.address,
        set: r.set,
      },
      actors: members.map((member) => ({
        ...member,
        act: mockAct(core.world, note.id, member.author, 7, query.account ?? '', {
          emoji,
          url: r.url,
          address: r.address,
          set: r.set,
        }),
      })),
    });
  }
  return rows;
}
function following(core: Core, account: string, articles = false): FollowingActivityRow[] {
  const w = core.world;
  const groups = new Map<
    string,
    { row: FollowingActivityRow; actors: Map<string, FollowingActivityRow> }
  >();
  const add = (
    id: string,
    pubkey: string,
    type: FollowingActivityRow['type'],
    at: number,
    emoji?: FollowingActivityRow['emoji'],
    own?: MNote,
  ): void => {
    const actor = byPubkey(pubkey)?.author;
    if (!actor || pubkey === account || !w.state.following.has(pubkey)) return;
    const note = w.byId.get(id);
    if (articles && (!note?.article || (type !== 'reaction' && type !== 'zap'))) return;
    const candidate: FollowingActivityRow = {
      kind: 'following',
      key: id,
      id,
      actor,
      actors: [actor],
      acts: [
        type === 'reaction' || type === 'repost'
          ? mockAct(
              w,
              id,
              actor,
              type === 'reaction' ? 7 : (note?.eventKind ?? 1) === 1 ? 6 : 16,
              account,
              emoji,
              type === 'repost' ? at : 0,
            )
          : type === 'zap'
            ? mockZap(w, { target: id, actor, msat: '21000', at }, account)
            : null,
      ],
      type,
      at,
      others: 0,
      note: note ? noteRow(w, note, { me: account }) : undefined,
      // As the Worker: a reply or quote row carries the followed person's own post.
      source: own ? noteRow(w, own, { me: account }) : undefined,
      emoji,
    };
    const slot = id;
    const previous = groups.get(slot);
    const members = previous?.actors ?? new Map<string, FollowingActivityRow>();
    if (!members.has(pubkey) || at > members.get(pubkey)!.at) members.set(pubkey, candidate);
    groups.set(slot, {
      row: !previous || at > previous.row.at ? candidate : previous.row,
      actors: members,
    });
  };
  for (const n of w.notes) {
    for (const r of n.reposts) add(n.id, r.by.author.pubkey, 'repost', r.at);
    for (const r of actors(core, n, { kind: 'reactors', id: n.id, account }))
      r.actors.forEach((member, i) => {
        // A reaction follows its note by a few minutes, so the types interleave down the list.
        const at = Math.min(core.now(), n.at + (i + 1) * 60_000);
        add(n.id, member.author.pubkey, 'reaction', at, r.emoji);
      });
    // Followed people who zapped: the mock's own senders, else one deterministic follower for a zapped note.
    const senders = n.zapSenders?.size
      ? [...n.zapSenders]
      : n.zaps > 0
        ? [...w.state.following].filter((pk) => pk !== n.by.author.pubkey).slice(0, 1)
        : [];
    for (const sender of senders) add(n.id, sender, 'zap', n.at + 60_000);
    if (n.re) add(n.re, n.by.author.pubkey, 'reply', n.at, undefined, n);
    if (n.quote) add(n.quote, n.by.author.pubkey, 'quote', n.at, undefined, n);
  }
  const ghost = [...w.state.following].find((pk) => byPubkey(pk));
  if (ghost) add(MISSING_NOTE_ID, ghost, 'repost', core.now() - 5 * 60_000);
  return [...groups.values()]
    .map(({ row, actors }) => {
      const members = [...actors.values()].sort((a, b) => b.at - a.at).slice(0, 8);
      return {
        ...row,
        actors: members.map((m) => m.actor),
        acts: members.map((m) => m.acts?.[0] ?? null),
        others: actors.size - 1,
      };
    })
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}
export function activityInput(core: Core, msg: ToEngine): boolean {
  if (msg.t === 'activity.close') return true;
  if (msg.t !== 'activity') return false;
  const q = msg.query;
  const limit = Math.min(100, Math.max(1, q.limit ?? 40));
  const offset = Math.min(6000, Math.max(0, q.offset ?? 0));
  if (q.kind === 'napplet-picks') {
    mockNappletPicks(core, msg.req, q.account, q.fetch ?? false, limit);
    return true;
  }
  if (q.kind === 'article-picks') {
    const all = following(core, q.account, true);
    const rows = all.slice(offset, offset + limit).flatMap((row) => (row.note ? [row.note] : []));
    core.post({
      t: 'activity',
      req: msg.req,
      rows,
      next: offset + limit < all.length ? offset + limit : null,
      pending: false,
    });
    return true;
  }
  if (q.kind === 'following') {
    const all = following(core, q.account);
    if (q.window) {
      const index = indexActivity(all, false);
      const w = activityWindow(index, q.window);
      const anchor = q.window.anchor;
      const returnKey =
        typeof anchor === 'object' && 'month' in anchor ? anchor.returnKey : undefined;
      const positions = index.timeline.positions.filter(
        (p, i) => (i >= w.start && i < w.end) || p.key === returnKey,
      );
      core.post({
        t: 'activity',
        req: msg.req,
        rows: w.rows,
        next: null,
        pending: false,
        window: {
          atTop: w.start === 0,
          cachedEnd: w.end === all.length,
          above: w.start,
          timeline: { ...index.timeline, positions, ...(w.key && { anchor: w.key }) },
        },
      });
      return true;
    }
    const cursor = q.cursor;
    const rows = cursor
      ? all.filter((r) => r.at < cursor.at || (r.at === cursor.at && r.key > cursor.key))
      : all.slice(offset);
    const page = rows.slice(0, limit);
    const tail = page.at(-1);
    const known = new Map(q.known?.map((k) => [k.key, k]));
    core.post({
      t: 'activity',
      req: msg.req,
      rows: page,
      next: !cursor && rows.length > limit ? offset + limit : null,
      cursor: cursor && tail && rows.length > limit ? { at: tail.at, key: tail.key } : undefined,
      updates: all.filter((r) => {
        const k = known.get(r.key);
        return (
          k &&
          (k.at !== r.at ||
            k.others !== r.others ||
            k.actors.join() !== r.actors?.map((a) => a.pubkey).join())
        );
      }),
      pending: false,
    });
  } else if (q.kind === 'reposters') {
    const rows = reposters(core, core.world.byId.get(q.id), q);
    core.post({
      t: 'activity',
      req: msg.req,
      rows: rows.slice(offset, offset + limit),
      next: offset + limit < rows.length ? offset + limit : null,
      pending: false,
    });
  } else {
    const note = core.world.byId.get(q.id);
    const all = note ? actors(core, note, q) : [];
    const members = all
      .flatMap((group) => group.actors.map((actor) => ({ group, actor })))
      .sort((a, b) => b.actor.at - a.actor.at);
    const page = new Map<string, ReactorRow>();
    for (const { group, actor } of members.slice(offset, offset + limit)) {
      const previous = page.get(group.key);
      page.set(group.key, { ...group, actors: [...(previous?.actors ?? []), actor] });
    }
    core.post({
      t: 'activity',
      req: msg.req,
      rows: [...page.values()],
      next: offset + limit < members.length ? offset + limit : null,
      pending: false,
    });
  }
  return true;
}
