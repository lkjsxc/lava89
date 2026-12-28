// Says once that the active account's follow list became much smaller by a change not made in this lava89, with both sizes
// and the way to Follow care (docs/design.md#follow-care). The engine decides, remembers and forgets it; this draws it.
// It stays until pressed: a toast that leaves by itself would be missed by the reader who was away when it happened.
import type { Engine } from '../engine/client.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { keepClear } from './notice-place.ts';

const SAID_MS = 100;

export function watchFollowDrop(
  engine: Pick<Engine, 'accounts' | 'act'>,
  layer: HTMLElement,
  openCare: () => void,
): () => void {
  let el: HTMLElement | undefined;
  let shown = '';
  /** Where the keyboard was before it came into the notice: closing puts it back there. */
  let back: HTMLElement | undefined;
  const draw = (): void => {
    const { accounts, active } = engine.accounts.get();
    const drop = active ? accounts.find((a) => a.author.pubkey === active)?.followDrop : undefined;
    const key = active && drop ? `${active} ${drop.from} ${drop.to}` : '';
    if (key === shown) return;
    shown = key;
    el?.remove();
    el = undefined;
    if (!active || !drop) return;
    const told = (): void => {
      const inside = el?.contains(document.activeElement);
      el?.remove();
      if (inside && back?.isConnected) back.focus({ preventScroll: true });
      void engine.act({ a: 'follow-drop.told', as: active });
    };
    const words = h('p', { role: 'status' });
    el = h(
      'div',
      {
        class: 'fdrop',
        'data-f': 'follow-drop',
        onfocusin: (e: Event) => {
          const from = (e as FocusEvent).relatedTarget;
          if (from instanceof HTMLElement && !el?.contains(from)) back = from;
        },
      },
      words,
      h('button', { type: 'button', class: 'btn', onclick: told }, t('fdrop.close')),
      h(
        'button',
        { type: 'button', class: 'btn primary', onclick: () => (told(), openCare()) },
        t('fdrop.open'),
      ),
    );
    let box = layer.querySelector<HTMLElement>('.toasts');
    if (!box) layer.append((box = h('div', { class: 'toasts' })));
    box.prepend(el);
    keepClear(box, layer.parentElement);
    // A screen reader says words that come into a status it already knows, not ones that arrive with it.
    setTimeout(() => {
      words.textContent = t('fdrop.text', { from: drop.from, to: drop.to });
    }, SAID_MS);
  };
  draw();
  const off = engine.accounts.subscribe(draw);
  return () => (off(), el?.remove());
}
