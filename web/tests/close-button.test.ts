import { expect, it, vi } from 'vitest';
import { closeButton } from '../src/wm/strip.ts';

const click = (el: HTMLElement, detail: number): void =>
  void el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));

it('closes only on a press that began on the ×, or from the keyboard', () => {
  const run = vi.fn();
  const x = closeButton(() => 1, run);
  document.body.append(x);
  // A tap on the tab's name whose click lands here after the bar scrolled under the finger.
  click(x, 1);
  expect(run).not.toHaveBeenCalled();
  x.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  click(x, 1);
  expect(run).toHaveBeenCalledTimes(1);
  // The press is used up by its click.
  click(x, 1);
  expect(run).toHaveBeenCalledTimes(1);
  // Enter or Space (detail 0) still closes.
  click(x, 0);
  expect(run).toHaveBeenCalledTimes(2);
  x.remove();
});
