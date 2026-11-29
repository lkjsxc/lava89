// The Write tab's formatting (docs/articles.md): buttons that act on the body's selection without taking the
// keyboard away (on a phone the keyboard stays up), and the keys a writer expects. Edits go in through the browser's
// own text insertion where it has one, so Undo takes them back like typing.
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import {
  type Edit,
  enterInList,
  indentList,
  insertBlock,
  link,
  prefixLines,
  wrap,
} from './write-text.ts';

const read = (area: HTMLTextAreaElement): Edit => ({
  value: area.value,
  start: area.selectionStart,
  end: area.selectionEnd,
});

/** Writes `next` into the field as one replacement of the part that changed, then selects as `next` says. */
export function apply(area: HTMLTextAreaElement, next: Edit): void {
  const old = area.value;
  let a = 0;
  while (a < old.length && a < next.value.length && old[a] === next.value[a]) a++;
  let b = 0;
  while (
    b < old.length - a &&
    b < next.value.length - a &&
    old[old.length - 1 - b] === next.value[next.value.length - 1 - b]
  )
    b++;
  const middle = next.value.slice(a, next.value.length - b);
  area.focus({ preventScroll: true });
  area.setSelectionRange(a, old.length - b);
  // execCommand keeps the browser's undo history; where it is missing the text is set directly.
  const done = document.execCommand?.('insertText', false, middle) === true;
  if (!done || area.value !== next.value) {
    area.value = next.value;
    area.dispatchEvent(new Event('input', { bubbles: true }));
  }
  area.setSelectionRange(next.start, next.end);
}

type Tool = readonly [key: Key, label: string, run: (e: Edit) => Edit | undefined];

export function tools(pickPicture: () => void): readonly Tool[] {
  return [
    ['write.fmt.heading', 'H', (e) => prefixLines(e, '## ')],
    ['write.fmt.bold', 'B', (e) => wrap(e, '**')],
    ['write.fmt.italic', 'I', (e) => wrap(e, '*')],
    ['write.fmt.link', '🔗', (e) => link(e, t('write.linkText'))],
    ['write.fmt.quote', '❝', (e) => prefixLines(e, '> ')],
    ['write.fmt.list', '•', (e) => prefixLines(e, '- ')],
    ['write.fmt.numbered', '1.', (e) => prefixLines(e, '1. ')],
    [
      'write.fmt.code',
      '</>',
      (e) =>
        e.value.slice(e.start, e.end).includes('\n') || e.start === e.end
          ? insertBlock(e, `\`\`\`\n${e.value.slice(e.start, e.end)}\n\`\`\``, 4)
          : wrap(e, '`'),
    ],
    ['write.fmt.image', '🖼', () => (pickPicture(), undefined)],
    ['write.fmt.rule', '—', (e) => insertBlock(e, '---')],
  ];
}

/** The strip of buttons. A press keeps the caret where it was: the mouse never takes focus, and a tap acts on
 * touchend (which, prevented, neither blurs the field nor synthesises a click). A slide scrolls the strip. */
export function formatStrip(area: HTMLTextAreaElement, list: readonly Tool[]): HTMLElement {
  const button = ([key, label, run]: Tool): HTMLElement => {
    const act = (): void => {
      const next = run(read(area));
      if (next) apply(area, next);
    };
    let touch: { x: number; y: number } | undefined;
    return h(
      'button',
      {
        class: `wtool w-${key.slice(10)}`,
        type: 'button',
        title: t(key),
        'aria-label': t(key),
        onmousedown: (e: Event) => e.preventDefault(),
        ontouchstart: (e: Event) => {
          const p = (e as TouchEvent).touches[0];
          touch = p ? { x: p.clientX, y: p.clientY } : undefined;
        },
        ontouchend: (e: Event) => {
          const p = (e as TouchEvent).changedTouches[0];
          if (!touch || !p || Math.hypot(p.clientX - touch.x, p.clientY - touch.y) > 10) return;
          e.preventDefault();
          act();
        },
        onclick: act,
      },
      label,
    );
  };
  return h('div', { class: 'wfmt', role: 'toolbar' }, list.map(button));
}

/** Keys in the body: lists continue on Enter and indent on Tab; Ctrl/Cmd with B, I or K format. */
export function bodyKeys(area: HTMLTextAreaElement): void {
  area.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return; // an IME is choosing: its Enter is not ours
    const mod = e.ctrlKey || e.metaKey;
    let next: Edit | undefined;
    if (e.key === 'Enter' && !e.shiftKey && !mod && !e.altKey) next = enterInList(read(area));
    else if (e.key === 'Tab' && !mod && !e.altKey) next = indentList(read(area), e.shiftKey);
    else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'b')
      next = wrap(read(area), '**');
    else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'i')
      next = wrap(read(area), '*');
    else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k')
      next = link(read(area), t('write.linkText'));
    if (!next) return;
    e.preventDefault();
    apply(area, next);
  });
  // An address pasted over selected words makes them a link to it.
  area.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text/plain').trim() ?? '';
    const sel = read(area);
    if (sel.start === sel.end || !/^https?:\/\/\S+$/.test(text)) return;
    if (sel.value.slice(sel.start, sel.end).includes('\n')) return;
    e.preventDefault();
    const words = sel.value.slice(sel.start, sel.end);
    const md = `[${words}](${text})`;
    const at = sel.start + md.length;
    apply(area, {
      value: sel.value.slice(0, sel.start) + md + sel.value.slice(sel.end),
      start: at,
      end: at,
    });
  });
}
