// Says once that the active account's follow list became much smaller by a change not made on this device, with both sizes
// and the way to Follow care (docs/design.md#follow-care). The engine decides, remembers and forgets it; this draws it.
// It stays until pressed: a toast that leaves by itself would be missed by the reader who was away when it happened.
import type { Engine } from '../engine/client.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';

export function watchFollowDrop(
  engine: Pick<Engine, 'accounts' | 'act'>,
  layer: HTMLElement,
  openCare: () => void,
): () => void {
  let el: HTMLElement | undefined;
  let shown = '';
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
      el?.remove();
      void engine.act({ a: 'follow-drop.told', as: active });
    };
    el = h(
      'div',
      { class: 'fdrop', 'data-f': 'follow-drop' },
      h('p', { role: 'status' }, t('fdrop.text', { from: drop.from, to: drop.to })),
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
  };
  draw();
  const off = engine.accounts.subscribe(draw);
  return () => (off(), el?.remove());
}
