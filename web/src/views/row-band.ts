/** The direct children of a feed list are in vertical document order. Search their current layout, including shifts. */
export function* rowsInBand(list: HTMLElement, top: number, bottom: number) {
  const rows = list.children;
  let first = 0;
  let end = rows.length;
  while (first < end) {
    const mid = (first + end) >> 1;
    if (rows[mid]!.getBoundingClientRect().bottom < top) first = mid + 1;
    else end = mid;
  }
  for (let index = first; index < rows.length; index++) {
    const row = rows[index]!;
    if (row.getBoundingClientRect().top > bottom) break;
    yield row;
  }
}

/** Include the list's neighboring content such as the profile header and drafts. */
export function* elementsInBand(
  root: HTMLElement,
  selector: string,
  top: number,
  bottom: number,
  list?: HTMLElement,
): Iterable<HTMLElement> {
  if (!list || !root.contains(list)) {
    yield* root.querySelectorAll<HTMLElement>(selector);
    return;
  }
  const orderedList = list;
  function* nearList(): Iterable<HTMLElement> {
    for (const row of rowsInBand(orderedList, top, bottom)) yield* matching(row, selector);
  }
  if (root === list) {
    yield* nearList();
    return;
  }
  function* visit(parent: Element): Iterable<HTMLElement> {
    for (const child of parent.children) {
      if (child === list) yield* nearList();
      else if (child.contains(orderedList)) {
        if (child instanceof HTMLElement && child.matches(selector)) yield child;
        yield* visit(child);
      } else yield* matching(child, selector);
    }
  }
  yield* visit(root);
}

function* matching(root: Element, selector: string): Iterable<HTMLElement> {
  if (root instanceof HTMLElement && root.matches(selector)) yield root;
  yield* root.querySelectorAll<HTMLElement>(selector);
}
