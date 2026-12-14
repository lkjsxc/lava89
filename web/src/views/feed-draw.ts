// The rows of a list as elements. A row whose view model did not change keeps its node; a note of which only the
// counts, reactions or the reader's own marks changed keeps its text and controls; day dividers
// are put between notes of different days.
import type { Row } from '../engine/protocol.ts';
import { dayOf } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { captureMenuScroll } from '../wm/menus.ts';
import { activityRow } from './activity-row.ts';
import { reuseAvatars } from './avatars.ts';
import { countActionStamp, onCountAction, withCountActions } from './count-actions.ts';
import { type MomentPart, renderMoment } from './feed-moment.ts';
import { disposeHeaderBanners } from './header-media.ts';
import { disposeLinkCards } from './link-cards.ts';
import type { MutedLine } from './muted-plan.ts';
import { bodySig, patchNote, renderNote } from './note.ts';
import { disposeNoteAudio, reuseNoteAudio } from './note-audio.ts';
import { createNoteFits } from './note-fold.ts';
import type { NoteImageQueue } from './note-image-queue.ts';
import { disposeNoteImages } from './note-media.ts';
import { renderProfileDetail } from './profile-detail.ts';
import {
  canMeasureReferenceViewport,
  holdReferenceAnchor,
  prepareReferenceSlots,
} from './reference-slot.ts';
import type { ViewEnv } from './registry.ts';
import { renderRelayHead } from './relay-head.ts';
import { rowTime } from './row-time.ts';
import { renderNotification, renderPerson, renderProfile } from './rows.ts';
import type { ThreadPart } from './thread-plan.ts';
import { renderZapFlow } from './zap-flow-row.ts';

/** A row of a list, a part of a thread that is not a note (thread-parts.ts), a moment tab's line or the line of
 * muted notes (muted-view.ts). */
export type ListRow = Row | ThreadPart | MomentPart | MutedLine;
const displayedNote = (row: ListRow) =>
  row.kind === 'note'
    ? row
    : row.kind === 'notification' || row.kind === 'following'
      ? (row.source ?? row.note)
      : undefined;

export type RowList = {
  /** Makes the list's children exactly these rows, in order. */
  draw(rows: readonly ListRow[], beforeFit?: () => void): void;
  node(key: string): HTMLElement | undefined;
  /** The row as drawn. */
  row(key: string): ListRow | undefined;
  /** Makes the next draw rebuild every row, retaining native playback elements by address. */
  clear(): void;
  dispose(): void;
};

export function createRowList(
  list: HTMLElement,
  env: ViewEnv,
  dates: boolean | (() => boolean),
  part?: (p: ThreadPart) => HTMLElement,
  queueImage?: NoteImageQueue,
  beforeProfileRemoval?: () => void,
  mutedLine?: (line: MutedLine) => HTMLElement,
  refresh?: () => void,
): RowList {
  const folds = createNoteFits(list, env.settings);
  let dated = typeof dates === 'function' ? dates() : dates;
  const nodes = new Map<
    string,
    {
      el: HTMLElement;
      sig: string;
      body?: string;
      row?: ListRow;
      dated?: boolean;
      pending?: string;
    }
  >(); // bound: rows of the window plus day dividers
  let shown: readonly ListRow[] = [];
  let source: readonly ListRow[] = [];
  const render = (
    row: ListRow,
    previous: HTMLElement | undefined,
    lazyFace: boolean,
    lazyReferences: boolean,
  ): HTMLElement | null => {
    if (row.kind === 'thread-part') return part?.(row) ?? null;
    if (row.kind === 'moment-part') return renderMoment(row, env);
    if (row.kind === 'muted-line') return mutedLine?.(row) ?? null;
    if (row.kind === 'note')
      return renderNote(row, env, dated, { previous, lazyFace, queueImage, lazyReferences });
    if (row.kind === 'profile') return renderProfile(row, env);
    if (row.kind === 'profile-detail') return renderProfileDetail(row, env);
    if (row.kind === 'zap') return renderZapFlow(row, env);
    if (row.kind === 'relay') return renderRelayHead(row, env);
    if (row.kind === 'person') return renderPerson(row, env);
    if (row.kind === 'notification') return renderNotification(row, env, lazyReferences);
    if (row.kind === 'following') return activityRow(row, env, lazyReferences);
    return null;
  };
  const offCountActions = onCountAction((as, id) => {
    if (
      as !== env.engine.accounts.get().active ||
      !source.some((row) => displayedNote(row)?.id === id)
    )
      return;
    if (refresh) refresh();
    else drawn.draw(source);
  });
  const drawn: RowList = {
    draw(rows, beforeFit) {
      source = rows;
      const capture = captureMenuScroll(list);
      const viewport = list.closest<HTMLElement>('.view');
      const lazyReferences = canMeasureReferenceViewport();
      let anchor: (() => void) | undefined;
      dated = typeof dates === 'function' ? dates() : dates;
      const as = env.engine.accounts.get().active ?? '';
      shown = rows.map((r) => {
        if (r.kind === 'note') return withCountActions(r, as);
        if (r.kind !== 'notification') return r;
        const source = r.source && withCountActions(r.source, as);
        const note = r.note && withCountActions(r.note, as);
        return source === r.source && note === r.note ? r : { ...r, source, note };
      });
      const want: HTMLElement[] = [];
      const unfitted: HTMLElement[] = [];
      const updates: (() => void)[] = [];
      const seen = new Set<string>();
      let eagerFaces = 6; // Start the head of the window ahead of the first layout and its lazy media.
      let day = dated ? dayOf(Date.now()) : '';
      const put = (key: string, sig: string, make: () => HTMLElement | null): void => {
        let n = nodes.get(key);
        if (!n || n.sig !== sig) {
          const made = make();
          if (!made) return;
          if (n) {
            const previous = n.el;
            const hasRefs = previous.querySelector('[data-ref-slot]');
            if (hasRefs && viewport) anchor ??= holdReferenceAnchor(list, viewport);
            const reuseReferences = hasRefs ? prepareReferenceSlots(previous, made) : undefined;
            updates.push(() => {
              if (previous.classList.contains('profile')) beforeProfileRemoval?.();
              reuseReferences?.();
              // A same-URL replacement joins pending images before its old consumer releases.
              disposeHeaderBanners(previous);
              disposeLinkCards(previous);
              disposeNoteImages(previous);
              reuseAvatars(previous, made);
              reuseNoteAudio(previous, made);
              disposeNoteAudio(previous);
            });
          }
          n = { el: made, sig };
          nodes.set(key, n);
          made.dataset.key = key;
          unfitted.push(made);
        }
        seen.add(key);
        want.push(n.el);
      };
      for (const row of shown) {
        const lazyFace = row.kind === 'note' && !row.hidden && eagerFaces-- <= 0;
        // A moment line counts as an item at its time: a divider for its own day goes above it.
        const at =
          row.kind === 'note' || row.kind === 'following'
            ? rowTime(row)
            : row.kind === 'moment-part' && !row.end
              ? row.at
              : 0;
        if (at && day && dayOf(at) !== day) {
          day = dayOf(at);
          put(`day:${day}`, day, () => h('div', { class: 'day' }, day));
        }
        const had = nodes.get(row.key);
        const note = displayedNote(row);
        const pending = note ? countActionStamp(as, note.id) : '';
        // Date separators describe the result window, never its profile header.
        const rowDated = row.kind === 'profile' ? false : dated;
        // Patches retain unchanged immutable row objects. Reuse their signatures too.
        if (had?.row === row && had.dated === rowDated && had.pending === pending) {
          seen.add(row.key);
          want.push(had.el);
          continue;
        }
        const sig = `${rowDated}:${pending}:${JSON.stringify(row)}`;
        if (
          row.kind === 'notification' &&
          had &&
          had.pending === pending &&
          had.body === JSON.stringify({ ...row, unread: undefined })
        ) {
          updates.push(() => had.el.classList.toggle('unread', row.unread));
          had.sig = sig;
        }
        if (
          row.kind === 'note' &&
          !row.hidden &&
          had &&
          had.sig !== sig &&
          had.body === bodySig(row)
        ) {
          updates.push(() => patchNote(had.el, row, env, dated));
          had.sig = sig;
        }
        put(row.key, sig, () => render(row, had?.el, lazyFace, lazyReferences));
        const now = nodes.get(row.key);
        if (now) (now.row = row), (now.dated = rowDated), (now.pending = pending);
        if (now && row.kind === 'note') now.body = bodySig(row);
        if (now && row.kind === 'notification')
          now.body = JSON.stringify({ ...row, unread: undefined });
      }
      for (const update of updates) update();
      // Prune stale rows first so the ordering pass never moves retained rows around a removed cursor.
      const wanted = new Set<Node>(want);
      for (const child of [...list.childNodes]) {
        if (wanted.has(child)) continue;
        if (
          child instanceof HTMLElement &&
          child.classList.contains('profile') &&
          nodes.get(child.dataset.key ?? '')?.el === child
        )
          beforeProfileRemoval?.();
        child.remove();
      }
      let cursor = list.firstChild;
      for (let index = 0; index < want.length; ) {
        const node = want[index++]!;
        if (node === cursor) cursor = cursor.nextSibling;
        else if (node.parentNode === list) list.insertBefore(node, cursor);
        else {
          const added = document.createDocumentFragment();
          added.append(node);
          while (index < want.length && want[index]!.parentNode !== list)
            added.append(want[index++]!);
          list.insertBefore(added, cursor);
        }
      }
      for (const [key, node] of nodes)
        if (!seen.has(key)) {
          disposeHeaderBanners(node.el);
          disposeLinkCards(node.el);
          disposeNoteImages(node.el);
          disposeNoteAudio(node.el);
          nodes.delete(key);
        }
      beforeFit?.();
      folds.fit(unfitted);
      capture();
      if (anchor) queueMicrotask(anchor);
    },
    node: (key) => nodes.get(key)?.el,
    row: (key) => shown.find((r) => r.key === key),
    clear: () => {
      for (const node of nodes.values()) {
        node.sig = '';
        node.body = undefined;
        node.row = undefined;
      }
    },
    dispose: () => {
      offCountActions();
      folds.dispose();
      for (const node of nodes.values()) {
        disposeHeaderBanners(node.el);
        disposeLinkCards(node.el);
        disposeNoteImages(node.el);
        disposeNoteAudio(node.el);
      }
      nodes.clear();
    },
  };
  return drawn;
}
