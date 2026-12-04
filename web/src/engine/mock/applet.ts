// Development fixtures for the applet read projection. No mock event is signed.
import type { AppletEvent, AppletEventRow, NappletManifest, Publish, Query } from '../protocol.ts';
import type { Core } from './engine.ts';
import { byHandle, type Person } from './people.ts';
import type { MNote } from './world.ts';

export type NappletFixture = {
  title: string;
  identifier: string;
  tags?: readonly string[];
  proof?: AppletEvent;
};

export function manifestOf(note: MNote): NappletManifest | undefined {
  if (!note.napplet) return undefined;
  const author = note.by.author.pubkey;
  const reference = `35129:${author}:${note.napplet.identifier}`;
  return {
    id: note.id,
    createdAt: Math.floor(note.at / 1000),
    author,
    kind: 35129,
    identifier: note.napplet.identifier,
    hash: note.napplet.proof?.tags.find(([tag]) => tag === 'x')?.[1] ?? note.id,
    title: note.napplet.title,
    description: note.text,
    servers: [],
    required: [],
    optional: [],
    reference,
    shareReference: reference,
    source: null,
    tags: note.napplet.tags ?? [],
  };
}

export function appletRow(note: MNote, manifests = false): AppletEventRow {
  const reaction = note.nappletReaction;
  const tags = reaction
    ? [
        ['e', reaction.target.id],
        ['k', String(reaction.target.kind)],
        ['p', reaction.target.author],
        ...(reaction.target.address ? [['a', reaction.target.address]] : []),
      ]
    : note.segments.flatMap((segment) =>
        segment.k === 'hashtag' ? [['t', segment.tag.toLowerCase()]] : [],
      );
  return {
    key: note.id,
    kind: 'applet-event',
    ...(reaction ? { nappletReaction: reaction } : {}),
    ...(manifests ? { manifest: manifestOf(note) } : {}),
    ...(note.cw || note.hidden
      ? {}
      : {
          event: note.napplet?.proof ?? {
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

export function seedMockNapplets(core: Core, events: readonly AppletEvent[]): void {
  for (const event of events.slice(0, 8)) {
    if (core.world.byId.has(event.id)) continue;
    const tag = (key: string) => event.tags.find(([name]) => key === name)?.[1] ?? '';
    const publisher = {
      ...byHandle('aoi'),
      author: { pubkey: event.pubkey, npub: '', name: 'lava89' },
    };
    core.world.arrive(publisher, event.content, event.created_at * 1000, {
      by: publisher,
      id: event.id,
      eventKind: event.kind,
      napplet: { title: tag('title'), identifier: tag('d'), proof: event },
    });
  }
  core.resync((q) => q.source === 'custom' || q.source === 'thread');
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

export function mockNappletAction(
  core: Core,
  self: Person,
  what: Extract<Publish, { k: 'nappletReaction' | 'nappletUnreact' }>,
): { id?: string } {
  const { world } = core;
  if (what.k === 'nappletReaction') {
    const { target, emoji, url, address } = what;
    const n = world.arrive(self, emoji, core.now(), { eventKind: 7 });
    n.nappletReaction = { target, id: n.id, key: target.address ?? target.id, emoji, url, address };
    core.resync((q) => q.source === 'custom');
    return { id: n.id };
  }
  for (const id of what.ids) {
    const n = world.byId.get(id);
    if (n?.nappletReaction && n.by.author.pubkey === core.me()) world.remove(id);
  }
  core.resync((q) => q.source === 'custom');
  return {};
}
