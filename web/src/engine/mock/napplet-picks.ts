import type { NappletPick } from '../../napplets/napplet-picks.ts';
import { manifestOf } from './applet.ts';
import type { Core } from './engine.ts';
import { byHandle, SECOND, SELF } from './people.ts';

// Repeated members (including across old and new manifest versions) count once.
const reactions: Record<string, readonly string[]> = {
  'Sketch pad': ['aoi', 'kenji', 'mio', 'sam', 'ada', 'aoi'],
  'Word ladder': ['kenji', 'mio', 'sam', 'ada'],
  'Star map': ['aoi', 'kenji', 'sam'],
  'Daily journal': ['lena', 'mio'],
  Pomodoro: ['aoi', 'kenji'],
  'Moon phase': ['sam'],
  Palette: ['mio'],
  'Pocket calculator': ['kenji'],
  'Habit grid': ['aoi'],
  'Not yet received': ['ada', 'sam'],
  Missing: ['mio'],
};

export function mockNappletPicks(
  core: Core,
  req: string,
  account: string,
  fetch: boolean,
  limit: number,
): void {
  const followed =
    account === SELF.author.pubkey
      ? core.world.state.following
      : account === SECOND.author.pubkey
        ? new Set(['hiroshi', 'priya'].map((h) => byHandle(h).author.pubkey))
        : new Set<string>();
  const make = (
    key: string,
    name: string,
    at: number,
    manifest?: NappletPick['manifest'],
    loading = false,
  ): NappletPick | undefined => {
    const actors = [...new Set(reactions[name] ?? [])]
      .map((h, i) => ({ pubkey: byHandle(h).author.pubkey, at: at - i * 60_000 }))
      .filter((a) => a.pubkey !== account && followed.has(a.pubkey));
    if (
      !actors.length &&
      (!manifest || manifest.author === account || !followed.has(manifest.author))
    )
      return;
    return {
      kind: 'napplet-pick',
      key,
      source: actors.length ? 'reacted' : 'followed-author',
      manifest: loading ? undefined : manifest,
      resolution: loading ? 'loading' : manifest ? 'ready' : 'unavailable',
      reactors: actors,
      reactorCount: actors.length,
      lastReactionAt: actors[0]?.at,
    };
  };
  const rows = new Map<string, NappletPick>();
  for (const note of core.world.notes) {
    const m = manifestOf(note);
    if (!m || rows.has(m.reference)) continue;
    const pick = make(m.reference, m.title ?? '', core.now() - note.id.charCodeAt(7) * 60_000, m);
    if (pick) rows.set(pick.key, pick);
  }
  const ghost = make(
    '35129:' + byHandle('priya').author.pubkey + ':missing',
    'Missing',
    core.now() - 180_000,
  );
  if (ghost) rows.set(ghost.key, ghost);
  const late = make(
    '35129:' + byHandle('hiroshi').author.pubkey + ':weather',
    'Not yet received',
    core.now() - 60_000,
    undefined,
    fetch,
  );
  if (late) rows.set(late.key, late);
  const ordered = [...rows.values()]
    .sort(
      (a, b) =>
        b.reactorCount - a.reactorCount ||
        (b.lastReactionAt ?? 0) - (a.lastReactionAt ?? 0) ||
        (b.manifest?.createdAt ?? 0) - (a.manifest?.createdAt ?? 0) ||
        a.key.localeCompare(b.key),
    )
    .slice(0, limit);
  const lateManifest = late
    ? {
        id: 'b'.repeat(64),
        createdAt: Math.floor(core.now() / 1000) - 9000,
        author: byHandle('hiroshi').author.pubkey,
        kind: 35129 as const,
        identifier: 'weather',
        hash: 'c'.repeat(64),
        title: 'Weather station',
        description: 'Local weather observations',
        servers: [],
        required: [],
        optional: [],
        reference: late.key,
        source: null,
        tags: ['science'],
      }
    : undefined;
  const send = (pending: boolean) =>
    core.post({
      t: 'activity',
      req,
      rows: ordered.map((r) =>
        r === late && !pending ? { ...r, manifest: lateManifest, resolution: 'ready' } : r,
      ),
      next: null,
      pending,
    });
  send(fetch);
  if (fetch) core.later(900, () => send(false));
}
