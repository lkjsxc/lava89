// A row opens on a press, behind on middle click (without starting browser autoscroll), and never on a press that
// ends a text selection. A press opens at once: instant opens win over double-click word selection (lead
// ruling, 2026-12-10); the second click of a mouse double-click opens nothing more (an open item's tab is not
// brought forward: owner Post 198021). A tap is never taken for a repeat: Chrome counts a tap on the spot of the last
// one as a second click even after the reader went elsewhere with another pointer, and that tap must still open.
// A press beside an open menu only closes the menu: the row under it stays shut, while a button under it still works.
import { closedMenu } from '../wm/menus.ts';

/** The second (or later) click of a mouse or pen double-click. */
export const repeated = (event: MouseEvent): boolean =>
  event.detail > 1 && (event as Partial<PointerEvent>).pointerType !== 'touch';

/** Whether the press now ending on `el` selected words: there is a selection and it is not the one there when the
 * press began. A selection left from before (Chrome can keep one anchored in a hidden tab after a double-click
 * opened a thread) does not stop the next press. A press with no pointer start (a test's bare click) checks only
 * that nothing is selected. */
export function trackSelection(el: HTMLElement): () => boolean {
  let before: string | undefined;
  el.addEventListener('pointerdown', () => void (before = String(getSelection())), true);
  return () => {
    const now = String(getSelection());
    return now !== '' && now !== before;
  };
}

/** One primary press on an element that opens something: `run` follows a press that did not select words. */
export function createPress(
  el: HTMLElement,
  run: (event: MouseEvent) => void,
): (event: MouseEvent) => void {
  const selected = trackSelection(el);
  return (event) => void (repeated(event) || selected() || run(event));
}

export function bindRowPointer(
  row: HTMLElement,
  excluded: string,
  open: (event: MouseEvent) => void,
  primary?: (event: MouseEvent) => void,
): void {
  const plain = (event: MouseEvent): boolean =>
    event.target instanceof Element && !event.target.closest(excluded);
  const selected = trackSelection(row);
  const go = (event: MouseEvent): void => void (selected() || open(event));
  row.addEventListener('click', (event) => {
    if (repeated(event) || closedMenu()) return;
    if (plain(event) && !selected()) (primary ?? open)(event);
  });
  row.addEventListener('mousedown', (event) => {
    if (event.button === 1 && plain(event)) event.preventDefault();
  });
  row.addEventListener('auxclick', (event) => {
    if (event.button === 1 && plain(event)) go(event);
  });
}
