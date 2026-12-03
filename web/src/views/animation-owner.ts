// Display-only: canvas draws the native image's default/first frame without reading
// pixels or fetching bytes. Keep the original element, layout and native request intact.
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import type { SettingsStore } from '../shared/settings.ts';

type Still = {
  canvas: HTMLCanvasElement;
  pill?: HTMLButtonElement;
  hosts: HTMLElement[];
};
const selector = 'img[data-animation]:not([data-animation="skip"])';
const MAX_EDGE = 1024;

export function createAnimationOwner(root: HTMLElement, settings: SettingsStore): () => void {
  // Strong references are limited to mounted images while autoplay is off.
  const held = new Map<HTMLImageElement, Still | null>();
  const playing = new Set<HTMLImageElement>();
  const hosts = new Map<HTMLElement, number>();
  let enabled = settings.get().autoplayAnimatedImages;
  let frame = 0;
  const positionHost = (el: HTMLElement): void => {
    const count = hosts.get(el);
    hosts.set(el, (count ?? 0) + 1);
    if (!count && getComputedStyle(el).position === 'static') el.classList.add('animation-host');
  };
  const releaseHost = (el: HTMLElement): void => {
    const count = hosts.get(el) ?? 1;
    if (count > 1) hosts.set(el, count - 1);
    else {
      hosts.delete(el);
      el.classList.remove('animation-host');
    }
  };
  const clear = (img: HTMLImageElement): void => {
    const still = held.get(img);
    if (!still) return;
    img.removeAttribute('data-animation-frozen');
    still.canvas.remove();
    still.canvas.width = still.canvas.height = 0;
    still.pill?.remove();
    for (const host of still.hosts) releaseHost(host);
    held.set(img, null);
  };
  const forget = (img: HTMLImageElement): void => {
    clear(img);
    resize.unobserve(img);
    intersection.unobserve(img);
    held.delete(img);
    playing.delete(img);
  };

  // The image remains the layout/focus/hit-test element. Overlay within the same
  // scrollport, using the actual containing block (also when the app is scaled).
  function place(el: HTMLElement, img: HTMLImageElement, pill = false): void {
    const parent = el.offsetParent;
    if (!(parent instanceof HTMLElement)) return;
    const bounds = parent.getBoundingClientRect();
    const target = img.getBoundingClientRect();
    const sx = bounds.width / (parent.offsetWidth || bounds.width) || 1;
    const sy = bounds.height / (parent.offsetHeight || bounds.height) || 1;
    const x = (target.left - bounds.left) / sx - parent.clientLeft + parent.scrollLeft;
    const y = (target.top - bounds.top) / sy - parent.clientTop + parent.scrollTop;
    el.style.left = `${x + (pill ? 5 : 0)}px`;
    el.style.top = `${y + (pill ? target.height / sy - el.offsetHeight - 5 : 0)}px`;
    if (!pill) {
      el.style.width = `${target.width / sx}px`;
      el.style.height = `${target.height / sy}px`;
    }
  }

  function freeze(img: HTMLImageElement): void {
    if (!img.complete || !img.naturalWidth || !img.offsetWidth || !img.offsetHeight) return;
    const parent = img.parentElement;
    if (!parent) return;
    const style = getComputedStyle(img);
    const scale = Math.min(
      1,
      MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight),
      (Math.max(img.offsetWidth, img.offsetHeight) * devicePixelRatio) /
        Math.max(img.naturalWidth, img.naturalHeight),
    );
    const canvas = h('canvas', {
      class: 'animation-still',
      'aria-hidden': 'true',
      width: Math.max(1, Math.round(img.naturalWidth * scale)),
      height: Math.max(1, Math.round(img.naturalHeight * scale)),
    });
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    try {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    } catch {
      return;
    }
    canvas.style.objectFit = style.objectFit;
    canvas.style.objectPosition = style.objectPosition;
    canvas.style.borderRadius = style.borderRadius;
    canvas.style.filter = style.filter;
    canvas.style.opacity = style.opacity;
    const parents = [parent];
    positionHost(parent);
    parent.append(canvas);
    place(canvas, img);
    img.setAttribute('data-animation-frozen', '');
    let pill: HTMLButtonElement | undefined;
    if (img.dataset.animation === 'media') {
      // Keep the play button out of existing links/buttons; media retains its zoom action.
      const interactive = img.closest('a, button');
      const host = interactive?.parentElement ?? parent;
      pill = h(
        'button',
        {
          class: 'animation-play',
          type: 'button',
          'aria-label': t('media.playAnimation'),
          onclick: (e) => {
            e.preventDefault();
            e.stopPropagation();
            playing.add(img);
            clear(img);
          },
        },
        icon('play'),
        'GIF',
      );
      if (host !== parent) {
        positionHost(host);
        parents.push(host);
      }
      host.append(pill);
      place(pill, img, true);
    }
    held.set(img, { canvas, pill, hosts: parents });
  }

  const refresh = (): void => {
    frame = 0;
    if (enabled) return;
    for (const [img, still] of held) {
      if (!root.contains(img)) {
        forget(img);
        continue;
      }
      if (playing.has(img)) continue;
      if (!img.offsetWidth || !img.offsetHeight) {
        clear(img);
        continue;
      }
      if (still && still.canvas.parentElement !== img.parentElement) clear(img);
      if (!held.get(img)) freeze(img);
      else if (still) {
        place(still.canvas, img);
        if (still.pill) place(still.pill, img, true);
      }
    }
  };
  const schedule = (): void => {
    if (!enabled && !frame) frame = requestAnimationFrame(refresh);
  };
  const intersection = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) playing.delete(e.target as HTMLImageElement);
    }
    schedule();
  });
  const resize = new ResizeObserver(schedule);
  const add = (img: HTMLImageElement): void => {
    if (enabled || held.has(img) || !root.contains(img) || !img.matches(selector)) return;
    held.set(img, null);
    intersection.observe(img);
    resize.observe(img);
    schedule();
  };
  const scan = (node: Element): void => {
    if (node instanceof HTMLImageElement) add(node);
    for (const img of node.querySelectorAll<HTMLImageElement>(selector)) add(img);
  };
  const mutations = new MutationObserver((entries) => {
    if (enabled) return;
    for (const entry of entries) {
      if (entry.type === 'attributes' && entry.target instanceof HTMLImageElement) {
        const img = entry.target;
        clear(img);
        playing.delete(img);
        if (img.matches(selector)) add(img);
        else forget(img);
      }
      for (const node of entry.addedNodes) if (node instanceof Element) scan(node);
    }
    for (const img of held.keys()) if (!root.contains(img)) forget(img);
    schedule();
  });
  const loaded = (e: Event): void => {
    if (enabled) return;
    if (e.target instanceof HTMLImageElement && e.target.matches(selector)) {
      clear(e.target);
      add(e.target);
      schedule();
    }
  };
  const watch = (): void => {
    mutations.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['src', 'data-animation'],
    });
    scan(root);
  };
  const unwatch = (): void => {
    mutations.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
    for (const img of held.keys()) forget(img);
  };
  const sync = (): void => {
    const next = settings.get().autoplayAnimatedImages;
    if (next === enabled) return;
    enabled = next;
    if (enabled) unwatch();
    else watch();
  };
  const off = settings.subscribe(sync);
  root.addEventListener('load', loaded, true);
  window.addEventListener('resize', schedule);
  if (!enabled) watch();
  return () => {
    off();
    unwatch();
    intersection.disconnect();
    resize.disconnect();
    root.removeEventListener('load', loaded, true);
    window.removeEventListener('resize', schedule);
  };
}
