// A row opens on a press, behind on middle click (without starting browser autoscroll), and never on a press that
// selects words (owner Post 195876, 2026-12-10).

/** How long a mouse press on words waits for the second press of a double-click, which selects a word instead.
 * Touch, and a press beside the words, open at once: a tap never becomes a double-click selection. */
export const WORD_PRESS_MS = 250;

/** Whether the press landed on the glyphs of a text node, not on a margin or a picture beside them. */
function onWords(event: MouseEvent): boolean {
  const at = document.caretRangeFromPoint?.(event.clientX, event.clientY);
  const node = at?.startContainer;
  if (!at || node?.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) return false;
  const range = document.createRange();
  const end = node.textContent.length;
  range.setStart(node, Math.min(at.startOffset, end - 1));
  range.setEnd(node, Math.min(at.startOffset + 1, end));
  for (const box of range.getClientRects())
    if (
      event.clientX >= box.left - 1 &&
      event.clientX <= box.right + 1 &&
      event.clientY >= box.top &&
      event.clientY <= box.bottom
    )
      return true;
  // The caret sits between two glyphs; the press may be on the one before it.
  if (at.startOffset > 0) {
    range.setStart(node, at.startOffset - 1);
    range.setEnd(node, at.startOffset);
    for (const box of range.getClientRects())
      if (event.clientX >= box.left - 1 && event.clientX <= box.right + 1) return true;
  }
  return false;
}

/** One primary press on an element that opens something: `run` follows a single press and never a press that leaves
 * words selected or that is part of a double-click. */
export function createPress(run: (event: MouseEvent) => void): (event: MouseEvent) => void {
  let waiting: ReturnType<typeof setTimeout> | undefined;
  return (event) => {
    clearTimeout(waiting);
    waiting = undefined;
    if (String(getSelection())) return;
    // Chrome counts quick taps as a double-click too, but a second tap selects nothing: only a mouse waits.
    if ((event as PointerEvent).pointerType !== 'mouse') return run(event);
    if (event.detail > 1) return;
    if (!onWords(event)) return run(event);
    waiting = setTimeout(() => {
      waiting = undefined;
      if (!String(getSelection())) run(event);
    }, WORD_PRESS_MS);
  };
}

export function bindRowPointer(
  row: HTMLElement,
  excluded: string,
  open: (event: MouseEvent) => void,
  primary?: (event: MouseEvent) => void,
): void {
  const plain = (event: MouseEvent): boolean =>
    event.target instanceof Element && !event.target.closest(excluded);
  const go = (event: MouseEvent): void => {
    if (!String(getSelection())) open(event);
  };
  const press = createPress(primary ?? open);
  row.addEventListener('click', (event) => {
    if (plain(event)) press(event);
  });
  row.addEventListener('mousedown', (event) => {
    if (event.button === 1 && plain(event)) event.preventDefault();
  });
  row.addEventListener('auxclick', (event) => {
    if (event.button === 1 && plain(event)) go(event);
  });
}
