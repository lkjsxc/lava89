// DOM builder (from ytenrich): never touches innerHTML. All UI is built with this.
export type Child = Node | string | number | null | undefined | false | readonly Child[];
type AttrValue = string | number | boolean | null | undefined | ((e: Event) => void);
export type Attrs = Record<string, AttrValue>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Attrs | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) setAttrs(el, attrs);
  append(el, children);
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** SVG counterpart of h() (icons). Attributes only, no listeners. */
export function svg(
  tag: string,
  attrs: Record<string, string | number>,
  ...children: SVGElement[]
): SVGElement {
  const el = document.createElementNS(SVG_NS, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}

/** Enumerated attributes whose `false` is a word, not an absence. */
const WORDS = new Set(['draggable', 'spellcheck', 'contenteditable']);

export function setAttrs(el: Element, attrs: Attrs): void {
  for (const [key, value] of Object.entries(attrs)) {
    if (typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (key === 'value' && el instanceof HTMLInputElement) el.value = String(value ?? '');
    else if (key === 'checked' && el instanceof HTMLInputElement) el.checked = value === true;
    // ARIA states are words: `aria-pressed="false"` says "a switch that is off", a missing one says "not a switch".
    // So are a few HTML attributes: a missing `draggable` leaves an image draggable, and a long press on a face in a
    // tab then lifts the picture (iOS, Android) and cancels the tab grab.
    else if (typeof value === 'boolean' && (key.startsWith('aria-') || WORDS.has(key)))
      el.setAttribute(key, String(value));
    else if (value === false || value === null || value === undefined) el.removeAttribute(key);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
}

export function append(parent: Node, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(parent, child);
    else if (child instanceof Node) parent.appendChild(child);
    else parent.appendChild(document.createTextNode(String(child)));
  }
}

export function replaceChildren(parent: Element, ...children: Child[]): void {
  parent.replaceChildren();
  append(parent, children);
}

/** Match the children without detaching retained controls on insertions or removals. */
export function syncChildren(parent: Element, children: readonly (Element | null)[]): void {
  const keep = new Set(children);
  for (const el of [...parent.children]) if (!keep.has(el)) el.remove();
  let cursor = parent.firstElementChild;
  for (const el of children) {
    if (!el) continue;
    if (el === cursor) cursor = cursor.nextElementSibling;
    else if (el.parentElement === parent && parent.moveBefore) parent.moveBefore(el, cursor);
    else parent.insertBefore(el, cursor);
  }
}
