import type { DuplicateCleanup } from './duplicate-cleanup.ts';

export type Wm = DuplicateCleanup & {
  open(kind: string, state?: object): void;
  launch(kind: string, state?: object): void;
  go(kind: string): void;
  compose(): void;
  newTab(): void;
  grabNewTab(e: PointerEvent, onClick: () => void, onDrag?: () => void): void;
  drop(kind: string): void;
  /** Back to the default arrangement (`undoable`: with Undo); false: no room to keep its tabs, nothing changed. */
  reset(undoable: boolean): boolean;
  /** Tab search over the current tile, or under `at` (the top bar's button). */
  search(at?: HTMLElement): void;
  show(tab: string): void;
  dispose(): void;
};
