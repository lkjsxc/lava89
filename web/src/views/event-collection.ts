import type { NoteRow } from '../engine/protocol.ts';
import { h, syncChildren } from '../shared/h.ts';
import { createRowList, type RowList } from './feed-draw.ts';
import { mountFeedKeys } from './feed-keys.ts';
import type { ViewEnv } from './registry.ts';

export type CollectionSection = {
  readonly id: string;
  readonly heading: HTMLElement;
  readonly rows: readonly NoteRow[];
  readonly detail?: (row: NoteRow) => HTMLElement | null;
  readonly status?: HTMLElement | null;
};

/** An ordered group of ordinary event rows. Its CSS responds to the surrounding pane. */
export function createEventCollection(el: HTMLElement, env: ViewEnv, resized: () => void) {
  const element = h('div', { class: 'event-collections' });
  const sections = new Map<string, { element: HTMLElement; list: RowList }>();
  let drawn: readonly CollectionSection[] = []; // Bound by the sections and window sizes provided by the view.
  let preview = 3;
  const observer = new ResizeObserver(() => {
    const next =
      getComputedStyle(element).getPropertyValue('--event-collection-preview').trim() === '6'
        ? 6
        : 3;
    if (next === preview) return;
    preview = next;
    resized();
  });
  observer.observe(el);
  const keys = mountFeedKeys({
    el,
    env,
    list: element,
    closes: false,
    row: (key) => [...sections.values()].map(({ list }) => list.row(key)).find(Boolean),
    node: (key) => [...sections.values()].map(({ list }) => list.node(key)).find(Boolean),
    moved: () => {},
    beforeStep: () => {},
    moreBelow: () => false,
    top: () => {
      el.scrollTop = 0;
    },
    collectionRows: () => [
      ...element.querySelectorAll<HTMLElement>('.event-collection > [data-key]'),
    ],
  });
  function draw(next: readonly CollectionSection[]): void {
    drawn = next;
    const keep = new Set(next.map(({ id }) => id));
    for (const [id, section] of sections) {
      if (keep.has(id)) continue;
      section.list.dispose();
      sections.delete(id);
    }
    syncChildren(
      element,
      next.map(({ id, heading, rows, detail, status }) => {
        let section = sections.get(id);
        if (!section) {
          const notes = h('div', { class: 'list event-collection' });
          section = {
            element: h('section', null, heading, notes),
            list: createRowList(notes, env, false, undefined, undefined, undefined, undefined, () =>
              draw(drawn),
            ),
          };
          sections.set(id, section);
        }
        const notes = section.element.children[1]!;
        section.list.draw(rows);
        for (const row of rows) {
          const node = section.list.node(row.key);
          if (!node) continue;
          node.tabIndex = -1;
          const previous = node.querySelector(':scope > .event-collection-detail');
          const extra = detail?.(row);
          if (extra) {
            extra.classList.add('event-collection-detail');
            if (previous) previous.replaceWith(extra);
            else node.append(extra);
          } else previous?.remove();
        }
        syncChildren(section.element, [heading, notes, status ?? null]);
        return section.element;
      }),
    );
    keys.paint();
  }
  return {
    element,
    draw,
    preview: () => preview,
    dispose(): void {
      observer.disconnect();
      keys.dispose();
      for (const { list } of sections.values()) list.dispose();
      sections.clear();
    },
  };
}
