// A single atomic Storage record can be copied without touching the source.
// For authority-bearing multi-record stores this is NOT a migration protocol.
export function renamedKey(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  previous: string,
  next: string,
): string {
  try {
    if (storage.getItem(next) !== null) return next;
    const value = storage.getItem(previous);
    if (value === null) return next;
    storage.setItem(next, value);
    return storage.getItem(next) === value ? next : previous;
  } catch {
    return previous;
  }
}
