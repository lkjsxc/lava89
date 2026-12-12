import type { Engine } from '../engine/client.ts';
import type { NoteRow } from '../engine/protocol.ts';
import type { Key } from '../shared/i18n.ts';
import type { SettingsStore } from '../shared/settings.ts';
import type { Disposer, Signal } from '../shared/signal.ts';
import type { ShareCapability } from '../shared/tab-link.ts';
import type { MenuItem } from '../wm/menus.ts';

export type OpenOpts = {
  readonly split?: boolean;
  readonly background?: boolean;
  /** What gets the keyboard back when the opened tab closes. */
  readonly from?: HTMLElement;
};
export type ViewEnv = {
  readonly engine: Engine;
  readonly settings: SettingsStore;
  /** The overlay layer menus open in. */
  readonly layer: HTMLElement;
  /** Unique name of this tab: the key of its saved state (`shared/view-state.ts`). */
  readonly instance: string;
  /** Renames this tab. */
  readonly setTitle: (title: string) => void;
  /** Whether the tab is in front (its element is on screen). */
  readonly visible: Pick<Signal<boolean>, 'get' | 'subscribe'>;
  /** Opens another tab in the same tile, right after this one, and focuses it (`split`: in a new tile split off to its right; nothing else ever goes to another tile). */
  readonly open: (kind: string, state?: object, opts?: OpenOpts) => void;
  /** Closes this tab. */
  readonly close: () => void;
  /** What this tab adds to its tile's "…" menu, asked each time the menu opens. */
  readonly menu: (items: () => readonly MenuItem[]) => void;
  /** Brings the workspace's tab of `kind` to the front (or opens one), then the keyboard to its control `[data-f=focus]`. */
  readonly go?: (kind: string, focus?: string) => void;
  /** Opens tab search, as O or the bar's search button does. */
  readonly search?: () => void;
  /** Puts this workspace back to its default arrangement, with Undo (`every`: all saved layouts, without). */
  readonly resetLayouts: (every: boolean) => void;
  /** A reply pressed on a note: true when this tab answers it itself (a thread's own field). */
  readonly reply?: (row: NoteRow) => boolean;
};
export type ViewDef = {
  readonly id: string;
  readonly title: Key;
  /** One line for the New tab page. */
  readonly hint?: Key;
  /** Offered on the New tab page (a thread or a profile needs something to show first). */
  readonly launch: boolean;
  /** The public/recipient-local share contract, never a saved-state snapshot. */
  readonly share: ShareCapability;
  /** Extra words the New tab page's filter matches. */
  readonly aliases?: string;
  /** The protocol version the engine must speak for this view to be offered. */
  readonly since?: number;
  readonly mount: (el: HTMLElement, env: ViewEnv) => Disposer;
};
