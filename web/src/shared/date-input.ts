/** A local calendar day or an absolute instant in Unix seconds. */
export type PeriodEdge = string | number;
export type PeriodSide = 'start' | 'end';
export type PeriodInput = { value: PeriodEdge } | { error: 'unreadable' | 'gap' };

export const padDatePart = (part: number): string => String(part).padStart(2, '0');
export const calendarDate = (y: number, m: number, d: number): string =>
  `${String(y).padStart(4, '0')}-${padDatePart(m)}-${padDatePart(d)}`;
export const localDate = (at: Date): string =>
  calendarDate(at.getFullYear(), at.getMonth() + 1, at.getDate());

const dayParts = (date: string): [number, number, number] | undefined => {
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return;
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const at = new Date(Date.UTC(year, month - 1, day));
  if (at.toISOString().slice(0, 10) === date) return [year, month - 1, day];
};

const validInstant = (second: number): boolean =>
  Number.isSafeInteger(second) && second >= 0 && second <= 253402300799;

/** The wire query takes inclusive milliseconds. */
export function periodBound(value: PeriodEdge | undefined, side: PeriodSide): number | undefined {
  if (typeof value === 'number') {
    if (validInstant(value)) return value * 1000 + (side === 'end' ? 999 : 0);
    return;
  }
  const parts = value && dayParts(value);
  if (!parts) return;
  const at = new Date(...parts);
  if (localDate(at) !== value) return;
  const [year, month, day] = parts;
  return side === 'start' ? at.getTime() : new Date(year, month, day + 1).getTime() - 1;
}

/** Date's local constructor takes the earlier instant in a fold. A round trip detects gaps. */
export function periodAt(
  date: string,
  [hour, minute, second]: readonly [number, number, number],
): PeriodInput {
  const parts = dayParts(date);
  if (
    !parts ||
    ![hour, minute, second].every(Number.isInteger) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  )
    return { error: 'unreadable' };
  const at = new Date(...parts, hour, minute, second);
  if (
    localDate(at) !== date ||
    at.getHours() !== hour ||
    at.getMinutes() !== minute ||
    at.getSeconds() !== second
  )
    return { error: 'gap' };
  const value = at.getTime() / 1000;
  return validInstant(value) ? { value } : { error: 'unreadable' };
}

export function formatPeriodInput(value: PeriodEdge | undefined): string {
  if (typeof value !== 'number') return (value ?? '').replaceAll('-', '/');
  if (!validInstant(value)) return '';
  const at = new Date(value * 1000);
  const clock = [at.getHours(), at.getMinutes(), ...(at.getSeconds() ? [at.getSeconds()] : [])];
  return `${localDate(at).replaceAll('-', '/')} ${clock.map(padDatePart).join(':')}`;
}

export function parsePeriodInput(raw: string, side: PeriodSide, now = new Date()): PeriodInput {
  const text = raw.normalize('NFKC').trim();
  const time = /\s(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  const date = parseDateInput(time ? text.slice(0, time.index) : text, side, now);
  if (!date) return { error: 'unreadable' };
  return time
    ? periodAt(date, [Number(time[1]), Number(time[2]), Number(time[3] ?? 0)])
    : { value: date };
}

/** A local calendar day. Never use Date's permissive string parser. */
export function parseDateInput(
  raw: string,
  edge: PeriodSide,
  now = new Date(),
): string | undefined {
  const text = raw.normalize('NFKC').trim().toLowerCase();
  const day = (y: number, m: number, d: number): string | undefined => {
    if (y < 100 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return undefined;
    const at = new Date(y, m - 1, d);
    return at.getFullYear() === y && at.getMonth() === m - 1 && at.getDate() === d
      ? calendarDate(y, m, d)
      : undefined;
  };
  const relative = /^(\d+)(日前|週間前|か月前|ヶ月前|年前|[dwmy])$/.exec(text);
  if (relative || /^(今日|昨日|today|yesterday)$/.test(text)) {
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const n = relative ? Number(relative[1]) : /^(昨日|yesterday)$/.test(text) ? 1 : 0;
    if (!Number.isSafeInteger(n) || n > 100000) return undefined;
    const unit = relative?.[2] ?? 'd';
    if (/^(年前|y)$/.test(unit) || /^(か月前|ヶ月前|m)$/.test(unit)) {
      const months = n * (/^(年前|y)$/.test(unit) ? 12 : 1);
      const target = new Date(at.getFullYear(), at.getMonth() - months + 1, 0);
      return day(
        target.getFullYear(),
        target.getMonth() + 1,
        Math.min(at.getDate(), target.getDate()),
      );
    }
    at.setDate(at.getDate() - n * (/^(週間前|w)$/.test(unit) ? 7 : 1));
    return day(at.getFullYear(), at.getMonth() + 1, at.getDate());
  }
  const normalized = text
    .replace(/[年/.-]/g, '/')
    .replace(/月/g, '/')
    .replace(/日$/, '')
    .replace(/\/$/, '');
  const compact = /^\d{8}$/.test(normalized)
    ? `${normalized.slice(0, 4)}/${normalized.slice(4, 6)}/${normalized.slice(6)}`
    : normalized;
  if (!/^(\d{4}(\/\d{1,2}){0,2}|\d{1,2}\/\d{1,2})$/.test(compact)) return undefined;
  const parts = compact.split('/').map(Number);
  const full = (parts[0] ?? 0) >= 100;
  const y = full ? (parts[0] as number) : now.getFullYear();
  const m = full ? parts[1] : parts[0];
  const d = full ? parts[2] : parts[1];
  const month = m ?? (edge === 'end' ? 12 : 1);
  return day(y, month, d ?? (edge === 'end' ? new Date(y, month, 0).getDate() : 1));
}
