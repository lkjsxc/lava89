// Workspaces: every layout family holds SPACES layouts and shows one, like virtual desktops. Which one shows is
// this tab's own choice; it is stored only as the start for the next page.
import type { LayoutGesture } from './layout-gesture.ts';

export const SPACES = 9;

/** What a controller needs of its workspace (`wm/store.ts` provides it). */
export type Space = {
  readonly index: number;
  readonly gesture?: LayoutGesture;
  /** The saved layout as stored (`undefined`: none yet). */
  readonly stored: unknown;
  readonly focus?: string;
  saveFocus?(id: string): void;
  save(layout: unknown, initial?: boolean): void;
  /** Tab ids this workspace has in the device's other layouts (the other screen size, other accounts). What a tab
   * holds is stored by its id, so a new tab must not take one of them. */
  taken?(): readonly string[];
  /** Calls back when the saved layout changes from elsewhere (a reset, another tab). */
  watch(fn: (stored: unknown) => void): () => void;
};

/** The workspace a stored `{ active }` names (1 when nothing usable is stored). */
export function parseActive(value: unknown): number {
  const n = (value as { active?: unknown } | null)?.active;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= SPACES ? n : 1;
}
