import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';

type Chips = {
  values(): readonly string[];
  change(next: string[]): void;
  parse?(text: string): Promise<string | undefined>;
  label?(text: string): string;
  list?: string;
};
export function chips(key: Key, options: Chips): HTMLElement {
  const group = h('span', { class: 'person-chips' });
  const input = h('input', { 'aria-label': t(key), list: options.list, size: 12 });
  const add = async (): Promise<void> => {
    const text = input.value.trim();
    if (!text) return;
    const value = options.parse ? await options.parse(text) : text;
    if (input.value.trim() !== text || !input.isConnected) return;
    if (!value) {
      input.setCustomValidity(t('custom.inputInvalid'));
      input.reportValidity();
      return;
    }
    input.value = '';
    options.change([...new Set([...options.values(), value])]);
    draw();
  };
  input.addEventListener('input', () => input.setCustomValidity(''));
  input.addEventListener('blur', () => void add());
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.isComposing) {
      ev.preventDefault();
      void add();
    }
  });
  const draw = (): void => {
    group.replaceChildren(
      ...options.values().map((value) => {
        const label = options.label?.(value) ?? value;
        return h(
          'button',
          {
            class: 'chip on clip',
            type: 'button',
            title: t('list.remove', { what: label }),
            onclick: () => {
              options.change(options.values().filter((item) => item !== value));
              draw();
            },
          },
          `${label} ×`,
        );
      }),
    );
  };
  draw();
  return h(
    'div',
    { class: 'custom-field' },
    h('span', null, t(key)),
    h('div', { class: 'ppeople' }, group, input),
  );
}
