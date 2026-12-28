// What the reader holds in a list while something arriving redraws it: the control with the keyboard, the caret, the
// text they selected and an open list of who reacted. A new row takes a row's place, or a row is moved, and the browser
// drops all of these. Call before the change; call the result after it.
const OPEN = 'reactors-toggle';

type Held = {
  readonly row: string | undefined;
  readonly control: HTMLElement;
  readonly name: string;
  readonly index: number;
  readonly caret: readonly [number, number] | undefined;
};
type Picked = {
  readonly row: string | undefined;
  readonly from: number;
  readonly text: string;
};

const rowOf = (parent: HTMLElement, node: Node | null): HTMLElement | undefined => {
  const at = node instanceof Element ? node : node?.parentElement;
  const row = at?.closest<HTMLElement>('[data-key]');
  return row && row !== parent && parent.contains(row) ? row : undefined;
};
const find = (parent: HTMLElement, key: string | undefined): HTMLElement | undefined =>
  key === undefined
    ? parent
    : [...parent.querySelectorAll<HTMLElement>('[data-key]')].find((r) => r.dataset.key === key);
/** A control by what it is, not by its state: its `data-f`, or its tag and first class. */
const nameOf = (el: HTMLElement): string => {
  if (el.dataset.f) return `[data-f="${CSS.escape(el.dataset.f)}"]`;
  const [first] = el.classList;
  return el.tagName.toLowerCase() + (first ? `.${CSS.escape(first)}` : '');
};
const matches = (scope: HTMLElement, name: string): HTMLElement[] => [
  ...(scope.matches(name) ? [scope] : []),
  ...scope.querySelectorAll<HTMLElement>(name),
];
const caretOf = (el: HTMLElement): Held['caret'] => {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
  const { selectionStart: from, selectionEnd: to } = el;
  return from === null || to === null ? undefined : [from, to];
};

function heldIn(parent: HTMLElement): Held | undefined {
  const control = document.activeElement;
  if (!(control instanceof HTMLElement) || control === parent || !parent.contains(control)) return;
  const row = rowOf(parent, control);
  const name = nameOf(control);
  const index = matches(row ?? parent, name).indexOf(control);
  return { row: row?.dataset.key, control, name, index, caret: caretOf(control) };
}

function pickedIn(parent: HTMLElement): Picked | undefined {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (!parent.contains(range.commonAncestorContainer)) return;
  const row = rowOf(parent, range.commonAncestorContainer);
  const before = document.createRange();
  before.selectNodeContents(row ?? parent);
  before.setEnd(range.startContainer, range.startOffset);
  return { row: row?.dataset.key, from: before.toString().length, text: range.toString() };
}

/** Where the selected words are now: a time or a count before them may have become longer or shorter. */
const nearest = (all: string, { from, text }: Picked): number | undefined => {
  const before = all.lastIndexOf(text, from);
  const after = all.indexOf(text, from);
  if (before < 0) return after < 0 ? undefined : after;
  return after >= 0 && after - from < from - before ? after : before;
};

/** Where a character of a row's text is. */
function point(scope: HTMLElement, at: number, end: boolean): [Node, number] | undefined {
  const walk = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
  let left = at;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const size = n.textContent?.length ?? 0;
    if (left < size || (end && left === size)) return [n, left];
    left -= size;
  }
  return undefined;
}

export function keepReader(parent: HTMLElement): () => void {
  const held = heldIn(parent);
  const picked = pickedIn(parent);
  const open = [...parent.getElementsByClassName(OPEN)]
    .filter((b) => b.getAttribute('aria-expanded') === 'true')
    .map((button) => ({ button, row: rowOf(parent, button)?.dataset.key }));
  return () => {
    for (const { button, row } of open) {
      if (button.isConnected || row === undefined) continue;
      const next = find(parent, row)?.getElementsByClassName(OPEN)[0];
      if (next instanceof HTMLElement && next.getAttribute('aria-expanded') !== 'true')
        next.click();
    }
    if (held && document.activeElement !== held.control) {
      const scope = find(parent, held.row);
      const to = held.control.isConnected
        ? held.control
        : scope && matches(scope, held.name)[held.index];
      if (to && !to.matches(':disabled')) {
        to.focus({ preventScroll: true });
        if (held.caret && to !== held.control)
          (to as HTMLInputElement).setSelectionRange(...held.caret);
      }
    }
    if (!picked?.text) return;
    const now = document.getSelection();
    if (now?.toString() === picked.text && parent.contains(now.anchorNode)) return;
    const scope = find(parent, picked.row);
    const at = scope && nearest(scope.textContent ?? '', picked);
    if (!scope || at === undefined) return; // those words are gone
    const from = point(scope, at, false);
    const to = point(scope, at + picked.text.length, true);
    if (!from || !to) return;
    const range = document.createRange();
    range.setStart(...from);
    range.setEnd(...to);
    now?.removeAllRanges();
    now?.addRange(range);
  };
}
