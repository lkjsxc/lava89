// A candidate belongs to one native insertion, in one field, for at most 300 ms. Resetting the
// collapsed selection before insertion separates that j from the preceding native undo transaction.
import { keySequence } from '../shared/keys.ts';

const PAIR_MS = 300;
const plainJ = (e: KeyboardEvent): boolean =>
  e.key === 'j' &&
  !e.repeat &&
  !e.isComposing &&
  e.keyCode !== 229 &&
  !e.ctrlKey &&
  !e.altKey &&
  !e.metaKey &&
  !e.shiftKey;

type Position = { value: string; at: number };
type Editor = {
  field: HTMLElement;
  read(): Position | undefined;
  separate(at: number): void;
  restore(p: Position): void;
};

function editor(field: HTMLElement): Editor | undefined {
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    if (field.readOnly || field.disabled || field.selectionStart === null) return;
    return {
      field,
      read: () =>
        field.selectionStart !== null && field.selectionStart === field.selectionEnd
          ? { value: field.value, at: field.selectionStart }
          : undefined,
      separate: (at) => field.setSelectionRange(at, at),
      restore: ({ value, at }) => {
        field.value = value;
        field.setSelectionRange(at, at);
      },
    };
  }
  // Plain text contenteditable hosts only. Rich editors can own their own undo history and markup.
  if (!field.isContentEditable) return;
  const plain = () =>
    !field.firstChild ||
    (field.childNodes.length === 1 &&
      (field.firstChild instanceof Text || field.firstChild instanceof HTMLBRElement));
  return {
    field,
    read() {
      const s = document.getSelection();
      if (!plain() || !s?.isCollapsed || !s.focusNode) return;
      const value = field.textContent ?? '';
      if (s.focusNode === field) return { value, at: s.focusOffset ? value.length : 0 };
      if (s.focusNode === field.firstChild) return { value, at: s.focusOffset };
    },
    separate(at) {
      document
        .getSelection()
        ?.collapse(field.firstChild instanceof Text ? field.firstChild : field, at);
    },
    restore({ value, at }) {
      field.textContent = value;
      document.getSelection()?.collapse(field.firstChild ?? field, at);
    },
  };
}

type Candidate = {
  edit: Editor;
  before: Position;
  after: Position;
  until: number;
  sequence: number;
  inserted: boolean;
  listeners: AbortController;
};
const same = (a: Position | undefined, b: Position): boolean =>
  a?.at === b.at && a.value === b.value;

/** Native undo of the isolated insertion; do not consume the second key if undo is unavailable.
 * If a different browser groups the edit unexpectedly, restore the first j before allowing the
 * second to type normally. No blind deletion of the character before the caret. */
function removeFirst(c: Candidate): boolean {
  if (!document.queryCommandEnabled('undo')) return false;
  document.execCommand('undo');
  const { edit, before, after } = c;
  if (edit.read()?.value === before.value) return true;
  if (!same(edit.read(), after)) {
    document.execCommand('redo');
    if (!same(edit.read(), after)) {
      edit.restore(after);
      edit.field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  return false;
}

export function createJjEscape(host: HTMLElement) {
  let candidate: Candidate | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const clear = (): void => {
    candidate?.listeners.abort();
    candidate = undefined;
    clearTimeout(expiry);
  };
  // The app-scoped capture also sees a pointer press whose view stops propagation.
  host.addEventListener('pointerdown', clear, true);
  window.addEventListener('pointerdown', clear);
  window.addEventListener('blur', clear);
  return {
    clear,
    take(e: KeyboardEvent, field: HTMLElement, enabled: boolean): boolean {
      const old = candidate;
      const canTake = enabled && plainJ(e) && field === document.activeElement;
      if (
        canTake &&
        old?.edit.field === field &&
        old.inserted &&
        e.timeStamp <= old.until &&
        keySequence() === old.sequence + 1 &&
        same(old.edit.read(), old.after)
      ) {
        clear();
        return removeFirst(old);
      }
      clear();
      if (!canTake) return false;
      const edit = editor(field);
      const before = edit?.read();
      if (!edit || !before) return false;
      edit.separate(before.at);
      const c: Candidate = {
        edit,
        before,
        after: {
          value: `${before.value.slice(0, before.at)}j${before.value.slice(before.at)}`,
          at: before.at + 1,
        },
        until: e.timeStamp + PAIR_MS,
        sequence: keySequence(),
        inserted: false,
        listeners: new AbortController(),
      };
      candidate = c;
      const options = { signal: c.listeners.signal, capture: true };
      field.addEventListener(
        'input',
        (event) => {
          const input = event as InputEvent;
          if (
            c.inserted ||
            input.isComposing ||
            input.inputType !== 'insertText' ||
            input.data !== 'j' ||
            !same(edit.read(), c.after)
          )
            clear();
          else c.inserted = true;
        },
        options,
      );
      field.addEventListener('compositionstart', clear, options);
      field.addEventListener('blur', clear, options);
      expiry = setTimeout(clear, PAIR_MS);
      return false;
    },
    dispose(): void {
      clear();
      host.removeEventListener('pointerdown', clear, true);
      window.removeEventListener('pointerdown', clear);
      window.removeEventListener('blur', clear);
    },
  };
}
