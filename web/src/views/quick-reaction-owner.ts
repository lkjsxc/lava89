import type { QuickReaction, SettingsStore } from '../shared/settings.ts';

const marker = '[data-quick-reaction]';
const controls = new WeakMap<
  HTMLElement,
  { settings: SettingsStore; update(quick: QuickReaction | null, key: string): void }
>();

export function drawQuickReaction(
  control: HTMLElement,
  settings: SettingsStore,
  draw: (quick: QuickReaction | null) => void,
): void {
  const quick = settings.get().quickReaction;
  let shown = JSON.stringify(quick);
  control.dataset.quickReaction = '';
  controls.set(control, {
    settings,
    update(next, key) {
      if (shown === key) return;
      shown = key;
      draw(next);
    },
  });
  draw(quick);
}

/** One settings subscription per workspace. Weak entries also cover rows kept detached by a view. */
export function installQuickReactions(root: HTMLElement, settings: SettingsStore): () => void {
  let quick = settings.get().quickReaction;
  let key = JSON.stringify(quick);
  const update = (control: HTMLElement): void => {
    const binding = controls.get(control);
    if (binding?.settings === settings) binding.update(quick, key);
  };
  const updateChildren = (parent: Element): void => {
    for (const control of parent.querySelectorAll<HTMLElement>(marker)) update(control);
  };
  const mounted = new MutationObserver((records) => {
    for (const { addedNodes } of records) {
      for (const node of addedNodes) {
        if (!(node instanceof HTMLElement) || !root.contains(node)) continue;
        update(node);
        updateChildren(node);
      }
    }
  });
  const stop = settings.subscribe((next) => {
    const signature = JSON.stringify(next.quickReaction);
    if (signature === key) return;
    quick = next.quickReaction;
    key = signature;
    // After a setting change, cached rows can reattach carrying the previous choice.
    mounted.observe(root, { childList: true, subtree: true });
    updateChildren(root);
  });
  return () => {
    mounted.disconnect();
    stop();
  };
}
