import { expect, it, vi } from 'vitest';
import { setLang } from '../src/shared/i18n.ts';
import { DOC_PAGES } from '../src/views/docs.ts';
import { docsFor } from '../src/views/docs-for.ts';
import { VIEWS } from '../src/views/registry.ts';
import { aboutTab } from '../src/wm/pane-menu.ts';

it('names an existing Documentation part for every kind of tab, or none on purpose', () => {
  const ids = new Set(DOC_PAGES.map((p) => p.id));
  const without: string[] = [];
  for (const { id } of VIEWS) {
    const page = docsFor(id);
    if (page) expect(ids.has(page), `${id}: ${page}`).toBe(true);
    else without.push(id);
  }
  // The Documentation itself, and tabs it does not describe yet. A new kind of tab has to be placed here or there.
  expect(without.sort()).toEqual(
    [
      'badges',
      'calendar',
      'calendar-event',
      'check',
      'docs',
      'follow-care',
      'follow-pack',
      'follow-packs',
      'live',
      'media',
      'rhythm',
      'stream',
      'trending',
    ].sort(),
  );
});

it('offers About this tab where there is a part, and opens the Documentation there', () => {
  setLang('en');
  const open = vi.fn();
  const [item, ...more] = aboutTab('notifications~2', open);
  expect(item?.label).toBe('About this tab');
  expect(more).toEqual([]);
  item?.run();
  expect(open).toHaveBeenCalledWith('docs', { page: 'guide-notifications' });
  expect(aboutTab('new', open)).toHaveLength(1);
  expect(aboutTab('docs', open)).toEqual([]);
});
