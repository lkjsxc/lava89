// The Write tab's fields (docs/articles.md): title, summary, the Markdown body and topics. Text fields grow with
// their text, so the tile scrolls and no field scrolls inside itself; every field is at least 16px (iOS).
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { createHighlight } from './write-highlight.ts';
import type { ArticleDraft } from './write-store.ts';

type Text = 'title' | 'summary' | 'body' | 'topics';

/** Grows a textarea to its content without moving what is on screen. */
export function grow(area: HTMLTextAreaElement): void {
  const scroller = area.closest<HTMLElement>('.view');
  const keep = scroller?.scrollTop;
  area.style.height = 'auto';
  area.style.height = `${area.scrollHeight + 2}px`;
  if (scroller && keep !== undefined) scroller.scrollTop = keep;
}

export function createFields(
  get: () => ArticleDraft,
  changed: (patch: Partial<ArticleDraft>) => void,
) {
  const area = (cls: string, key: Text, attrs: Record<string, string>): HTMLTextAreaElement => {
    const el = h('textarea', {
      class: `wfield ${cls}`,
      rows: '1',
      placeholder: t(`write.${key}`),
      'aria-label': t(`write.${key}`),
      ...attrs,
    });
    el.value = get()[key];
    el.addEventListener('input', () => {
      if (key !== 'body' && el.value.includes('\n')) {
        // A title or summary is one paragraph: a pasted line break becomes a space.
        const at = el.selectionStart;
        el.value = el.value.replace(/\s*\n\s*/g, ' ');
        el.setSelectionRange(at, at);
      }
      if (key !== 'body') grow(el);
      changed({ [key]: el.value });
    });
    return el;
  };
  const title = area('wtitle', 'title', { enterkeyhint: 'next', autocapitalize: 'sentences' });
  const summary = area('wsummary', 'summary', {
    enterkeyhint: 'next',
    autocapitalize: 'sentences',
  });
  const body = area('wbody', 'body', {
    rows: '10',
    spellcheck: 'true',
    autocapitalize: 'sentences',
    enterkeyhint: 'enter',
  });
  const source = createHighlight(body);
  let pendingGrow = 0;
  body.addEventListener('input', () => {
    if (!pendingGrow)
      pendingGrow = requestAnimationFrame(() => {
        pendingGrow = 0;
        grow(body);
      });
  });
  const topics = h('input', {
    class: 'wfield wtopics',
    type: 'text',
    placeholder: t('write.topics'),
    'aria-label': t('write.topics'),
    autocapitalize: 'none',
    enterkeyhint: 'done',
    value: get().topics,
  });
  topics.addEventListener('input', () => changed({ topics: topics.value }));
  // Enter in the title or the summary goes on to the next field, as on a form.
  const onward = (from: HTMLElement, to: HTMLElement): void =>
    from.addEventListener('keydown', (e) => {
      const k = e as KeyboardEvent;
      if (k.key !== 'Enter' || k.isComposing || k.keyCode === 229) return;
      e.preventDefault();
      to.focus();
    });
  onward(title, summary);
  onward(summary, body);
  onward(topics, body);
  return {
    title,
    summary,
    body,
    source,
    topics,
    /** Puts a draft's text into the fields (another draft chosen); a field with the keyboard is left alone. */
    fill(d: ArticleDraft): void {
      for (const [el, key] of [
        [title, 'title'],
        [summary, 'summary'],
        [body, 'body'],
        [topics, 'topics'],
      ] as const) {
        if (el === document.activeElement && el.value === d[key]) continue;
        el.value = d[key];
        if (el instanceof HTMLTextAreaElement) grow(el);
      }
      source.update();
    },
    growAll(): void {
      for (const el of [title, summary, body]) grow(el);
    },
  };
}
