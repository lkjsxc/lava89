// Whether a feed's first row (the filter, the notification toggles) is shown. The tab's own choice, made in its tile's
// "…" menu and saved with the tab, goes before the setting. The setting starts as "hidden on a phone, shown elsewhere"
// (owner Post 438297): a phone's first screen goes to notes, and the row is two presses away.
// A row that leaves something out is always drawn, so hiding one takes the filter back first and the item says so.

import { t } from '../shared/i18n.ts';
import type { FilterRow } from '../shared/settings.ts';
import type { ViewEnv } from './view-def.ts';

/** The width of the bar's phone layout (wm/host.ts). */
const PHONE = '(max-width: 480px)';

/** What the setting alone gives. Pure, tested. */
export const rowByDefault = (setting: FilterRow, phone: boolean): boolean =>
  setting === 'show' || (setting === 'wide' && !phone);

export function createBarChoice(o: {
  readonly env: ViewEnv;
  readonly slot: HTMLElement;
  readonly state: { row?: boolean };
  save(): void;
  draw(): void;
  /** Whether the row leaves anything out now. */
  narrows(): boolean;
  /** Takes every narrowing back and asks again. */
  clear(): void;
  /** Forgets that a key asked for the row. */
  forget?(): void;
}) {
  const { env, slot, state } = o;
  const phone = globalThis.matchMedia?.(PHONE);
  const usual = (): boolean => rowByDefault(env.settings.get().filterRow, phone?.matches ?? false);
  const wanted = (): boolean => state.row ?? usual();
  const choose = (on: boolean): void => {
    // The same as the setting: nothing to remember, and the tab follows the setting again.
    state.row = on === usual() ? undefined : on;
    if (!on) o.forget?.();
    o.save();
    if (!on && o.narrows()) o.clear();
    else o.draw();
    if (on) slot.scrollIntoView({ block: 'nearest' });
  };
  let was = wanted();
  const follow = (): void => {
    if (was !== wanted()) (was = wanted()), o.draw();
  };
  const off = env.settings.subscribe(follow);
  phone?.addEventListener('change', follow);
  env.menu(() => {
    // A moment is one time, not a list to narrow: it has no row (feed-moment.ts).
    if (slot.closest('.moment-tab')) return [];
    const on = slot.childElementCount > 0;
    const label = !on ? 'filter.rowShow' : o.narrows() ? 'filter.rowClear' : 'filter.rowHide';
    return [{ label: t(label), run: () => choose(!on) }];
  }, 'row');
  return {
    wanted,
    dispose(): void {
      off();
      env.menu(() => [], 'row');
      phone?.removeEventListener('change', follow);
    },
  };
}
