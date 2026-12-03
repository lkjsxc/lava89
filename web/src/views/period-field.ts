import { parseDateInput } from '../shared/date-input.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';

/** Commit on leaving or Enter. An unreadable value never changes the last good filter. */
export function periodField(
  edge: 'start' | 'end',
  label: Key,
  value: string | number | undefined,
  commit: (value: string | number | undefined) => void,
  raw?: string,
  draft?: (raw: string) => void,
): HTMLElement {
  // Exact seconds can arrive from a public tab link before the full date/time picker ships.
  const display = (edge: string | number | undefined): string => {
    if (typeof edge !== 'number') return (edge ?? '').replaceAll('-', '/');
    const d = new Date(edge * 1000);
    const pad = (n: number): string => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };
  const hint = h('div', { class: 'date-hint error', hidden: true }, t('filter.dateUnreadable'));
  const field = h('input', {
    type: 'text',
    size: 10,
    value: raw ?? display(value),
    placeholder: 'yyyy/mm/dd',
    'aria-label': t(label),
    title: t(label),
  });
  const accept = (): void => {
    const next =
      typeof value === 'number' && field.value === display(value)
        ? value
        : field.value.trim()
          ? parseDateInput(field.value, edge)
          : undefined;
    const invalid = !!field.value.trim() && next === undefined;
    hint.hidden = !invalid;
    field.setAttribute('aria-invalid', String(invalid));
    if (invalid) return;
    field.value = display(next);
    value = next;
    commit(next);
  };
  field.addEventListener('input', () => draft?.(field.value));
  field.addEventListener('blur', accept);
  if (raw && raw !== display(value) && !parseDateInput(raw, edge)) {
    hint.hidden = false;
    field.setAttribute('aria-invalid', 'true');
  }
  field.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) e.preventDefault(), field.blur();
  });
  return h('div', { class: 'date-field' }, field, hint);
}
