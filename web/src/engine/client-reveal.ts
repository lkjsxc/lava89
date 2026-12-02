// Which open lists may show a note for the reader: those in front whose view holds the element, narrowest view first.
// A view may hold several (a profile has its pins and its notes); the caller asks each until one shows the note.
export function revealScopes(
  owners: ReadonlyMap<string, HTMLElement>,
  visible: ReadonlySet<string>,
  from: Element,
): string[] {
  let narrow: HTMLElement | undefined;
  let subs: string[] = [];
  for (const [sub, owner] of owners) {
    if (!visible.has(sub) || !owner.contains(from)) continue;
    if (narrow && !narrow.contains(owner)) continue;
    if (owner !== narrow) (narrow = owner), (subs = []);
    subs.push(sub);
  }
  return subs;
}
