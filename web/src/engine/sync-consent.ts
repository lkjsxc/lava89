// Consent backoff belongs to this browser session, not durable capability preferences.
const failureKey = (account: string): string => `sync-denied:${account}`;
const failures = new Map<string, string>();
export function sessionFailure(account: string, value?: string | null): string | undefined {
  const key = failureKey(account);
  if (value === null) failures.delete(key);
  else if (value !== undefined) failures.set(key, value);
  try {
    if (value === null) sessionStorage.removeItem(key);
    else if (value !== undefined) sessionStorage.setItem(key, value);
    else return sessionStorage.getItem(key) ?? failures.get(key);
  } catch {
    // Storage can be unavailable in embedded or restricted pages.
  }
  return failures.get(key);
}
export const paused = (code: unknown): code is string =>
  code === 'signer-refused' || code === 'signer-timeout';
