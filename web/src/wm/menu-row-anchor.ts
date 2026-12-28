// The three-dot menu and the emoji picker of an exact note or act in a feed follow its redraws.
// Scope the identity to the owning list row, not every appearance of the event.
export function createRowMenuAnchor(initial: HTMLElement) {
  const owner = initial.closest<HTMLElement>('.list > [data-key]');
  const list = owner?.parentElement;
  const view = list?.closest<HTMLElement>('.view');
  const key = owner?.dataset.key;
  const which = ['actx-more', 'actx-pick', 'a-more', 'a-smile'].find((c) =>
    initial.classList.contains(c),
  );
  const isAct = which?.startsWith('actx') ?? false;
  const selector = `button.${which}${isAct ? ':not(.off)' : ''}`;
  const identity = (button: HTMLElement): string | undefined =>
    isAct
      ? button.dataset.act
      : // A reply row also holds the ⋯ of the note it answers or quotes (note-card.ts), which has its own id.
        (button.closest<HTMLElement>('.ref-acts')?.dataset.ref ??
        button.closest<HTMLElement>('[data-note]')?.dataset.note);
  const id = identity(initial);
  if (!which || !list || !view || !key || !id) return undefined;

  let anchor = initial;
  const matches = (button: HTMLElement): boolean =>
    button.matches(selector) && identity(button) === id;
  return {
    key,
    list,
    view,
    resolve(): HTMLElement | undefined {
      if (!list.isConnected) return undefined;
      if (
        anchor.isConnected &&
        anchor.closest<HTMLElement>('.list > [data-key]')?.dataset.key === key &&
        list.contains(anchor) &&
        matches(anchor)
      )
        return anchor;
      const row = [...list.children].find((child) => (child as HTMLElement).dataset.key === key);
      const candidates = [...(row?.querySelectorAll<HTMLElement>(selector) ?? [])].filter(matches);
      // Never attach to a different occurrence of the event or a different act in a grouped row.
      if (candidates.length === 1 && candidates[0]) return (anchor = candidates[0]);
      return undefined;
    },
  };
}
