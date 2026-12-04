// The keys that work in every tab: moving between tabs and tiles, closing one, searching them, the pairs that go
// somewhere (G then H), the composer, the list of keys, and Escape out of a field. Single keys never fire while typing; the Alt+Shift ones do
// not either, so the same chord can keep its meaning inside text (selecting by word on Apple devices).
import { type KeyId, pressed, typing } from '../shared/keys.ts';
import { createJjEscape } from './jj-escape.ts';
import { popoverOpen } from './menus.ts';

export type WmKeyOps = {
  /** The tab beside the one in front of the current tile (wrapping). */
  tab(dir: 1 | -1): void;
  tile(dir: 1 | -1): void;
  /** The tab in front moves to the next tile. */
  send(): void;
  newTab(): void;
  /** The current tile fills the workspace, or all tiles show again. */
  fill(): void;
  /** All tiles show again; false when none was filling the workspace (Escape then means nothing here). */
  restore(): boolean;
  close(): void;
  reopen(): void;
  /** Shows a tab of this kind in the current tile: the one that is there, or a new one (starting with `state`). */
  go(kind: string, state?: object): void;
  /** The composer, with the keyboard in it. */
  compose(): void;
  /** The field that searches the open tabs and what a new one could be. */
  search(): void;
};

export function mountWmKeys(
  ops: WmKeyOps,
  host: HTMLElement,
  jjEnabled: () => boolean,
): () => void {
  const jj = createJjEscape(host);
  // An action that returns false did not take the key, which goes on to the browser.
  const table: readonly (readonly [KeyId, () => unknown])[] = [
    ['tabPrev', () => ops.tab(-1)],
    ['tabNext', () => ops.tab(1)],
    ['tilePrev', () => ops.tile(-1)],
    ['tileNext', () => ops.tile(1)],
    ['tabToTile', ops.send],
    ['tabNew', ops.newTab],
    ['tabClose', ops.close],
    ['tabReopen', ops.reopen],
    ['tileFill', ops.fill],
    ['tileRestore', ops.restore],
    ['goHome', () => ops.go('home')],
    ['goNotifications', () => ops.go('notifications')],
    ['goBookmarks', () => ops.go('bookmarks')],
    ['goMessages', () => ops.go('messages')],
    ['compose', ops.compose],
    ['tabSearch', ops.search],
    ['help', () => ops.go('docs', { page: 'shortcuts' })],
  ];
  const key = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || popoverOpen()) return jj.clear();
    const field = e.target as HTMLElement | null;
    if (typing(e)) {
      // One level out of a field: the keyboard goes to the tab it is in, and the single keys work again.
      const view = field?.closest<HTMLElement>('.view');
      if (!view || !field?.isConnected) return jj.clear();
      if (!jj.take(e, field, jjEnabled()) && !pressed(e, 'back')) return;
      e.preventDefault();
      if (view.tabIndex < 0) view.tabIndex = -1;
      view.focus({ preventScroll: true });
      if (document.activeElement !== view) field.blur();
      return;
    }
    jj.clear();
    const hit = table.find(([id]) => pressed(e, id));
    if (hit && hit[1]() !== false) e.preventDefault();
  };
  window.addEventListener('keydown', key);
  return () => {
    jj.dispose();
    window.removeEventListener('keydown', key);
  };
}
