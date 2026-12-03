import { formatPeriodInput, type PeriodEdge, parsePeriodInput } from '../shared/date-input.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { createPeriodPicker, periodError } from './period-picker.ts';

/** Commit on leaving or Enter. An unreadable value never changes the last good filter. */
export function createPeriodField(
  edge: 'start' | 'end',
  label: Key,
  value: PeriodEdge | undefined,
  commit: (value: PeriodEdge | undefined) => void,
  raw?: string,
  draft?: (raw: string) => void,
): HTMLElement {
  let saved = value;
  let dirty = raw !== undefined;
  let opening = false;
  let picker: HTMLDialogElement | undefined;
  const hint = h('div', { class: 'date-hint error', hidden: true, id: crypto.randomUUID() });
  const field = h('input', {
    type: 'text',
    value: raw ?? formatPeriodInput(value),
    placeholder: t('filter.datePlaceholder'),
    'aria-label': t(label),
    'aria-describedby': hint.id,
    title: t(label),
  });
  const showError = (error?: 'gap' | 'unreadable'): void => {
    hint.hidden = !error;
    hint.textContent = error ? periodError(error) : '';
    field.setAttribute('aria-invalid', String(!!error));
  };
  const set = (next: PeriodEdge | undefined): void => {
    saved = next;
    dirty = false;
    showError();
    field.value = formatPeriodInput(next);
    commit(next);
  };
  const accept = (): void => {
    if (!dirty || opening || picker?.open) return;
    if (!field.value.trim()) return set(undefined);
    const result = parsePeriodInput(field.value, edge);
    if ('error' in result) return showError(result.error);
    set(result.value);
  };
  const toggle = h(
    'button',
    {
      type: 'button',
      class: 'date-pick',
      title: t('filter.pickDate'),
      'aria-label': t('filter.pickDate'),
      'aria-haspopup': 'dialog',
      'aria-expanded': false,
    },
    icon('calendar'),
  );
  const anchor = h('div', { class: 'date-control' }, field, toggle);
  toggle.addEventListener('pointerdown', (e) => {
    if (document.activeElement === field) e.preventDefault();
  });
  toggle.addEventListener('click', () => {
    const candidate = dirty ? parsePeriodInput(field.value, edge) : undefined;
    const initial = candidate && 'value' in candidate ? candidate.value : saved;
    opening = true;
    const opened = createPeriodPicker(edge, initial, anchor, (next) => {
      dirty = false;
      toggle.focus({ preventScroll: true });
      set(next);
    });
    picker = opened;
    opening = false;
    toggle.setAttribute('aria-expanded', 'true');
    opened.addEventListener(
      'close',
      () => {
        if (picker === opened) {
          toggle.setAttribute('aria-expanded', 'false');
          picker = undefined;
        }
        opened.remove();
      },
      { once: true },
    );
  });
  field.addEventListener('input', () => {
    dirty = true;
    draft?.(field.value);
  });
  field.addEventListener('blur', accept);
  if (raw?.trim()) {
    const result = parsePeriodInput(raw, edge);
    if ('error' in result) showError(result.error);
  }
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      field.blur();
    }
  });
  return h('div', { class: 'date-field' }, anchor, hint);
}
