// A shell digest can change without a release. Compare canonical release numbers from the build.
export function isRelease(value: unknown): value is string {
  return typeof value === 'string' && /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(value);
}

export function newerRelease(current: string, candidate: string): boolean {
  if (!isRelease(current) || !isRelease(candidate)) return false;
  const parts = current.split('.').map(Number);
  for (const [i, value] of candidate.split('.').entries()) {
    const difference = Number(value) - (parts[i] ?? 0);
    if (difference) return difference > 0;
  }
  return false;
}

const key = 'lava89:reload-request';
type Request = { at: number; from: string; reason: 'boot-retry' | 'shell-update'; to?: string };

function read(storage: Storage): Request | undefined {
  const raw = storage.getItem(key);
  if (!raw || raw.length > 256) return;
  const value = JSON.parse(raw);
  if (
    Number.isSafeInteger(value?.at) &&
    value.at > 0 &&
    value.at <= 8.64e15 &&
    isRelease(value.from) &&
    (value.reason === 'boot-retry' || (value.reason === 'shell-update' && isRelease(value.to)))
  )
    return value;
}

// Consume the tab's marker once, independently of other tabs sharing the origin.
// Neither storage is required to boot or to retry a failed boot.
function consume(): Request | undefined {
  try {
    const request = read(sessionStorage);
    sessionStorage.removeItem(key);
    return request;
  } catch {
    return;
  }
}
const previous = consume();

export function reloadPage(reason: 'boot-retry' | 'shell-update', to?: string): void {
  const raw = JSON.stringify({ at: Date.now(), from: __VERSION__, reason, to });
  try {
    localStorage.setItem(key, raw);
  } catch {
    // Quota and storage policy must not stop a requested reload.
  }
  try {
    sessionStorage.setItem(key, raw);
  } catch {
    // The origin-wide record still has a timestamp.
  }
  location.reload();
}

function describe(request: Request): string {
  const target = request.reason === 'shell-update' ? ` -> ${request.to}` : '';
  return [new Date(request.at).toISOString(), request.reason, request.from + target].join(' ');
}

// Only included when the reader copies the existing About report. No URLs or account data.
export function reloadReport(): string {
  const navigation = performance.getEntriesByType?.('navigation')[0] as
    | PerformanceNavigationTiming
    | undefined;
  const discarded = (document as Document & { wasDiscarded?: boolean }).wasDiscarded;
  const lines = [`navigation=${navigation?.type ?? 'unknown'} discarded=${discarded ?? 'unknown'}`];
  if (previous) lines.push(`tab reload request=${describe(previous)}`);
  try {
    const latest = read(localStorage);
    if (latest && latest.at !== previous?.at)
      lines.push(`latest origin reload request=${describe(latest)}`);
  } catch {
    // Ignore unavailable or malformed records.
  }
  return lines.join('\n');
}
