// The tile the tap guard tests press on.
import { vi } from 'vitest';
import { guardTaps } from '../src/views/tap-guard.ts';

/** A tile with two rows, each with a button; `tops` says where each row is drawn. */
export function scene() {
  let observed: (() => void) | undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(f: () => void) {
        observed = f;
      }
      observe(): void {}
      disconnect(): void {}
    },
  );
  const view = document.createElement('div');
  const list = document.createElement('div');
  const tops: Record<string, number> = { a: 0, b: 100 };
  let width = 390;
  const rows = ['a', 'b'].map((key) => {
    const row = document.createElement('article');
    row.className = 'note';
    row.dataset.key = key;
    const button = document.createElement('button');
    row.append(button);
    list.append(row);
    vi.spyOn(row, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, tops[key] ?? 0, 390, 90),
    );
    vi.spyOn(button, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, (tops[key] ?? 0) + 60, 40, 28),
    );
    return { row, button };
  });
  view.append(list);
  document.body.append(view);
  vi.spyOn(view, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width, 600));
  const off = guardTaps(view, list);
  const clicks: string[] = [];
  for (const [i, r] of rows.entries())
    r.button.addEventListener('click', () => clicks.push(['a', 'b'][i] ?? ''));
  const down = (el: Element, pointerType = 'touch', clientY = 0): void =>
    void el.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerType, clientY }),
    );
  /** The click that ends a press, sent where the browser sends it. */
  const up = (el: Element): void =>
    void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  const tap = (el: Element, pointerType = 'touch', clientY = 0): void => {
    down(el, pointerType, clientY);
    up(el);
  };
  /** A mouse comes to rest at `clientY` (the press tests aim at x 0), over the tile unless `on` says elsewhere. */
  const rest = (clientY = 0, clientX = 0, on: Element = view): void =>
    void on.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX, clientY }),
    );
  const key = (el: Element): void =>
    void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
  const resized = (): void => observed?.();
  const setWidth = (next: number): void => void (width = next);
  return { view, rows, tops, down, up, tap, rest, key, resized, setWidth, clicks, off };
}
