import type { SyncRecord } from './protocol.ts';
import {
  canonical,
  load,
  type Meta,
  newer,
  type Projection,
  persist,
  refresh,
  sameRevision,
  saveEdit,
  seeded,
  serialize,
  stage,
} from './record-sync-meta.ts';
import type { SyncClient, SyncReply } from './sync-types.ts';
/** Whose copy is joined: a page of this device, another device's, one newer than this device's restored edit, or the
 * first one a device ever read. */
export type Source = 'page' | 'device' | 'newer' | 'first';
export type Binding = {
  snapshot(): unknown;
  bindOwner?(account: string): void;
  dispose?(): void;
  orderByEdit?: boolean;
  receiveOnly?(content: unknown): boolean;
  gesture?: { beforeApply(): Promise<void> | undefined; cancel(): void };
  /** Validate and apply without emitting a local mutation; false on invalid data. */
  apply(content: unknown, localEdit?: boolean): boolean;
  /** An explicit, safe repair of invalid record data; not ordinary normalization. */
  repair?(content: unknown): unknown | undefined;
  project?: Projection;
  /** Joins two edits of `base` made apart; `mine` wins where both changed the same thing. */
  merge?(base: unknown, mine: unknown, theirs: unknown, from: Source): unknown | undefined;
};
export type Entry = Binding & {
  meta: Meta;
  seen: string;
  changed: number;
  timer?: ReturnType<typeof setTimeout>;
  writing: boolean;
  refused?: string;
  unsaved?: boolean;
  shown?: string; // The journal text this page last applied or committed.
  own?: string; // The last edit token made on this page.
};
export const apply = (entry: Entry, text: string, localEdit = false): boolean => {
  try {
    if (!entry.apply(JSON.parse(text), localEdit)) return false;
    entry.seen = canonical(entry.snapshot());
    entry.shown = text;
    return true;
  } catch {
    return false;
  }
};

function join(entry: Entry, base: string | undefined, mine: string, theirs: string, from: Source) {
  try {
    const parsed = base === undefined ? undefined : JSON.parse(base);
    const joined = entry.merge?.(parsed, JSON.parse(mine), JSON.parse(theirs), from);
    return joined === undefined ? undefined : canonical(joined);
  } catch {
    return;
  }
}

/** Commits an edit. A page that had not yet shown the journal's tree (a sibling's edit still on its way, or a page
 * back from the browser's cache) adds its own change to that tree instead of replacing it. */
export function commitEdit(
  account: string,
  tag: string,
  entry: Entry,
  current: string,
  checkpoint: boolean,
): boolean {
  const { shown } = entry; // Older than an edit storage refused, so that edit is joined too.
  const held = entry.meta.pending ?? entry.meta.base;
  const stale = shown !== undefined && held !== undefined && held !== shown;
  const next = (!checkpoint && stale && join(entry, shown, current, held, 'page')) || current;
  if (!saveEdit(account, tag, entry, next, checkpoint)) return false;
  entry.own = entry.meta.edit;
  entry.shown = next;
  if (next !== current) apply(entry, next, true);
  return true;
}

/** The pending tree after a verified record from elsewhere: both sides' changes. An edit made on this page wins a
 * real conflict; one restored from an earlier session wins only over older records. */
function rebase(account: string, tag: string, entry: Entry, text: string, record: SyncRecord) {
  const { meta } = entry;
  const mine = meta.pending as string;
  if (!entry.merge || text === mine || text === meta.base || meta.sent?.includes(record.id))
    return mine;
  if (meta.base === undefined)
    // With a revision but no base, storage had no room for it: nothing tells the two sides apart.
    return (!meta.id && join(entry, seeded(account, tag), mine, text, 'first')) || mine;
  const first =
    (entry.own !== undefined && entry.own === meta.edit) || (meta.intentAt ?? 0) >= record.at;
  return join(entry, meta.base, mine, text, first ? 'device' : 'newer') ?? mine;
}

export function propose(
  client: SyncClient,
  account: string,
  tag: string,
  entry: Entry,
  sent: string,
  current: () => boolean,
) {
  const { meta } = entry;
  const { at, id } = meta.proposal && newer(meta.proposal, meta) ? meta.proposal : meta;
  return client.request(
    account,
    {
      op: 'write',
      tag,
      content: JSON.parse(sent),
      ...(id ? { after: { at, id } } : {}),
      ...(meta.intentAt !== undefined ? { intentAt: meta.intentAt } : {}),
    },
    (revision) =>
      serialize(account, tag, entry.orderByEdit, () => {
        if (!current() || !entry.orderByEdit) return false;
        const latest = refresh(account, tag, entry);
        if (
          latest.edit === meta.edit &&
          latest.pending === sent &&
          newer(revision, latest) &&
          (!latest.proposal || newer(revision, latest.proposal))
        ) {
          latest.proposal = revision;
          latest.sent = [...(latest.sent ?? []), revision.id].slice(-8);
          return (
            persist(account, tag, entry) &&
            current() &&
            refresh(account, tag, entry).edit === meta.edit
          );
        }
        return false;
      }),
  );
}
export async function reconcile(
  account: string,
  tag: string,
  entry: Entry,
  result: SyncReply,
  current: () => boolean,
) {
  const idle = entry.gesture?.beforeApply();
  if (idle) await idle;
  await serialize(account, tag, entry.orderByEdit, () => {
    if (!current() || entry.unsaved) return;
    for (const record of result.records) {
      if (record.tag !== tag) continue;
      const text = canonical(entry.project ? entry.project(record.content) : record.content);
      const shared = refresh(account, tag, entry).pending;
      if (
        (shared && shared !== (entry.meta.pending ?? text)) ||
        (!newer(record, entry.meta) &&
          (entry.meta.base !== undefined || !sameRevision(record, entry.meta)))
      )
        continue;
      // A retired record cannot publish a conflict. Keep both inputs for its recipient.
      if (entry.orderByEdit && entry.meta.pending) {
        // Deliberately rebase the current generation on the highest observed
        // signed floor. A read cannot complete a particular proposal.
        if (
          entry.meta.pending === text &&
          !entry.meta.proposal &&
          !entry.writing &&
          entry.meta.attempt < 0
        )
          stage(entry, undefined);
        else entry.meta.pending = rebase(account, tag, entry, text, record);
        entry.meta.base = text;
      } else if (entry.meta.pending && entry.meta.pending !== text) {
        if (entry.receiveOnly && !entry.receiveOnly(record.content)) continue;
        entry.meta.base = entry.receiveOnly ? text : undefined;
      } else {
        if (!apply(entry, text)) continue;
        stage(entry, undefined);
        entry.meta.base = text;
      }
      entry.meta.at = record.at;
      entry.meta.id = record.id;
      persist(account, record.tag, entry);
    }
    if (entry.repair && load(account, tag, entry.project).pending === entry.meta.pending) {
      const source = entry.meta.pending ?? entry.meta.base ?? canonical(entry.snapshot());
      const repaired = entry.repair(JSON.parse(source));
      if (repaired !== undefined && apply(entry, canonical(repaired))) {
        stage(entry, entry.seen === entry.meta.base ? undefined : entry.seen);
        entry.changed = Date.now();
        persist(account, tag, entry);
      }
    }
    if (entry.orderByEdit && current()) adopt(account, tag, entry);
  });
}

export function adopt(account: string, tag: string, entry: Entry) {
  if (entry.unsaved) return;
  const meta = refresh(account, tag, entry);
  const text = meta.pending ?? meta.base;
  if (text && text !== entry.seen) apply(entry, text, Boolean(meta.pending));
  else if (text) entry.shown = text;
}
