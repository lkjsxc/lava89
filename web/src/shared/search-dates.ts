import { parseDateInput, periodBound } from './date-input.ts';

/** The @ form carries the exact instants of older saved filters, including DST folds. */
export function searchDate(key: 'since' | 'until', value: string, now: Date): number | undefined {
  const side = key === 'since' ? 'start' : 'end';
  if (/^@\d+$/.test(value)) return periodBound(Number(value.slice(1)), side);
  if (/^\d+h$/.test(value)) {
    const hours = Number(value.slice(0, -1));
    if (hours <= 2400000) return now.getTime() - hours * 3600000;
    return;
  }
  if (!/^(?:\d{4}(?:-\d\d(?:-\d\d)?)?|\d+d)$/.test(value)) return;
  return periodBound(parseDateInput(value, side, now), side);
}
