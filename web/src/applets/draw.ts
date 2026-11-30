import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { mediaSource } from '../shared/media-source.ts';
import type { ViewEnv } from '../views/registry.ts';
import { asObject, type WireObject } from './abi.ts';
import { appletReadSurface, hexId } from './reads.ts';

type ControlValue = string | boolean | null;
type Send = (id: string, value: ControlValue, trusted: boolean) => void;
type Surface = ReturnType<typeof appletReadSurface>;
type Part = { el: HTMLElement; shape: string; used: boolean; surface?: Surface };
const text = (x: unknown): string => (typeof x === 'string' ? x.slice(0, 16_000) : '');
const dataSaver = (): boolean =>
  (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true ||
  matchMedia('(prefers-reduced-data: reduce)').matches;

const children = (parent: HTMLElement, nodes: HTMLElement[]): void => {
  nodes.forEach((node, i) => {
    if (parent.children[i] !== node) parent.insertBefore(node, parent.children[i] ?? null);
  });
  while (parent.children.length > nodes.length) parent.lastElementChild?.remove();
};

export function createAppletDraw(env: ViewEnv, root: HTMLElement, send: Send) {
  const parts = new Map<string, Part>(); // Bound by two successive 128-node trees.
  let visible = false;
  let count = 0;
  let surfaces = 0;
  const control = (id: string, data: WireObject, type: string): HTMLElement => {
    const fire = (event: Event, value: ControlValue): void => send(id, value, event.isTrusted);
    if (type === 'button') {
      return h('button', {
        type: 'button',
        class: 'btn applet-button',
        onclick: (e) => fire(e, null),
      });
    }
    if (type === 'toggle') {
      const input = h('input', { type: 'checkbox', onchange: (e) => fire(e, input.checked) });
      return h('label', { class: 'applet-toggle' }, input, h('span'));
    }
    if (type === 'select') {
      const select = h('select', { onchange: (e) => fire(e, select.value) });
      return h('label', { class: 'applet-select' }, h('span'), select);
    }
    const el =
      data.multiline === true
        ? h('textarea', { class: 'applet-field', rows: 4, maxlength: 16000 })
        : h('input', { class: 'applet-field', type: 'text', maxlength: 16000 });
    let composing = false;
    el.addEventListener('compositionstart', () => {
      composing = true;
    });
    el.addEventListener('compositionend', (e) => {
      composing = false;
      fire(e, el.value);
    });
    el.addEventListener('input', (e) => {
      if (!composing && !(e as InputEvent).isComposing) fire(e, el.value);
    });
    return el;
  };

  const part = (
    key: string,
    shape: string,
    create: () => HTMLElement,
    resource?: (el: HTMLElement) => Surface,
  ): HTMLElement => {
    let found = parts.get(key);
    if (found?.shape !== shape) {
      found?.surface?.dispose();
      const el = create();
      const surface = resource?.(el);
      surface?.visible(visible);
      found = { shape, el, surface, used: false };
      parts.set(key, found);
    }
    found.used = true;
    return found.el;
  };
  const unknown = (): HTMLElement => h('p', { class: 'muted' }, t('applet.unknown'));
  function draw(value: unknown, path: string, depth: number): HTMLElement | undefined {
    if (++count > 128 || depth > 12) return;
    const node = asObject(value);
    if (!node) return unknown();
    const type = text(node.type);
    if (type === 'column' || type === 'row' || type === 'center') {
      const el = part(path, type, () => h('div', { class: `applet-${type}` }));
      const nested = Array.isArray(node.children) ? node.children.slice(0, 128 - count) : [];
      children(
        el,
        nested.flatMap((child, i) => {
          const next = draw(child, `${path}.${i}`, depth + 1);
          return next ? [next] : [];
        }),
      );
      return el;
    }
    if (type === 'text') {
      const style = text(node.style);
      const el = part(path, `text:${style}`, () =>
        style === 'heading'
          ? h('h3')
          : style === 'strong'
            ? h('strong')
            : h('p', {
                class: style === 'muted' ? 'muted' : style === 'display' ? 'applet-display' : '',
              }),
      );
      if (el.textContent !== text(node.text)) el.textContent = text(node.text);
      return el;
    }
    if (type === 'divider') return part(path, type, () => h('hr'));
    if (type === 'meter') {
      const el = part(path, type, () => h('div', { class: 'applet-meter' }, h('span')));
      const bar = el.firstElementChild as HTMLElement;
      const value = Math.min(1, Math.max(0, Number(node.value) || 0));
      // Glide forward between updates; a reset jumps back instead of running backwards.
      bar.style.transition = value < Number(bar.dataset.value ?? 0) ? 'none' : '';
      bar.style.transform = `scaleX(${value})`;
      bar.dataset.value = String(value);
      return el;
    }
    if (type === 'image') {
      const input = text(node.url);
      const src = /^https:\/\//i.test(input) && !dataSaver() ? mediaSource(input) : undefined;
      if (!src) return part(path, 'image:alt', () => h('span', { class: 'muted' }, text(node.alt)));
      return part(path, `image:${src}:${text(node.alt)}`, () =>
        h('img', {
          src,
          alt: text(node.alt),
          loading: 'lazy',
          decoding: 'async',
          referrerpolicy: 'no-referrer',
        }),
      );
    }
    if (
      (type === 'notes' && asObject(node.filter)) ||
      (type === 'note' && hexId(node.id)) ||
      (type === 'profile' && hexId(node.pubkey))
    ) {
      if (++surfaces > 8) return unknown();
      return part(
        path,
        `${type}:${JSON.stringify([node.filter, node.id, node.pubkey])}`,
        () => h('div', { class: `applet-${type}` }),
        (el) => appletReadSurface(env, type, node, el),
      );
    }
    if (['input', 'button', 'toggle', 'select'].includes(type) && typeof node.id === 'string') {
      const id = node.id.slice(0, 256);
      const el = part(path, `${type}:${id}:${node.multiline === true}`, () =>
        control(id, node, type),
      );
      syncControl(el, node, type);
      return el;
    }
    return unknown();
  }
  return {
    render(view: WireObject): void {
      count = 0;
      surfaces = 0;
      for (const old of parts.values()) old.used = false;
      const node = draw(view, 'root', 0);
      children(root, node ? [node] : []);
      for (const [key, old] of parts) {
        if (old.used) continue;
        old.surface?.dispose();
        parts.delete(key);
      }
    },
    visible(on: boolean): void {
      visible = on;
      for (const old of parts.values()) old.surface?.visible(on);
    },
    clear(): void {
      for (const old of parts.values()) old.surface?.dispose();
      parts.clear();
      root.replaceChildren();
    },
  };
}

function syncControl(el: HTMLElement, node: WireObject, type: string): void {
  if (type === 'button' && el instanceof HTMLButtonElement) {
    if (el.textContent !== text(node.label)) el.textContent = text(node.label);
    el.disabled = node.disabled === true;
  } else if (
    type === 'input' &&
    (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
  ) {
    const placeholder = text(node.placeholder);
    el.placeholder = placeholder;
    el.setAttribute('aria-label', placeholder || text(node.id));
    if (el !== document.activeElement && el.value !== text(node.value)) el.value = text(node.value);
  } else if (type === 'toggle') {
    const input = el.querySelector('input');
    const label = el.querySelector('span');
    if (input) input.checked = node.value === true;
    if (label && label.textContent !== text(node.label)) label.textContent = text(node.label);
  } else if (type === 'select') {
    const select = el.querySelector('select');
    const label = el.querySelector('span');
    if (!select || !label) return;
    if (label.textContent !== text(node.label)) label.textContent = text(node.label);
    const options = Array.isArray(node.options) ? node.options.slice(0, 64) : [];
    const signature = JSON.stringify(options);
    if (select.dataset.options !== signature) {
      select.replaceChildren(
        ...options.flatMap((option) => {
          const item = asObject(option);
          return item ? [h('option', { value: text(item.value) }, text(item.label))] : [];
        }),
      );
      select.dataset.options = signature;
    }
    select.value = text(node.value);
  }
}
