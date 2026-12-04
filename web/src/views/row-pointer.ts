// A row opens behind on middle click, without starting browser autoscroll.
export function bindRowPointer(
  row: HTMLElement,
  excluded: string,
  open: (event: MouseEvent) => void,
  primary?: (event: MouseEvent) => void,
): void {
  const plain = (event: MouseEvent): boolean =>
    event.target instanceof Element && !event.target.closest(excluded);
  const go = (event: MouseEvent): void => {
    if (!String(getSelection())) open(event);
  };
  row.addEventListener('click', (event) => {
    if (plain(event)) (primary ?? go)(event);
  });
  row.addEventListener('mousedown', (event) => {
    if (event.button === 1 && plain(event)) event.preventDefault();
  });
  row.addEventListener('auxclick', (event) => {
    if (event.button === 1 && plain(event)) go(event);
  });
}
