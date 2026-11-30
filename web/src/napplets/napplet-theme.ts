import type { Envelope } from './napplet-inner.ts';

const colors = (owner: HTMLElement) => {
  const style = getComputedStyle(owner);
  const token = (name: string): string => style.getPropertyValue(name).trim();
  return {
    background: token('--bg'),
    text: token('--fg'),
    primary: token('--accent'),
    seal: token('--seal'),
    faint: token('--faint'),
    line: token('--line'),
    raised: token('--raised'),
  };
};

export function createNappletTheme(owner: HTMLElement, signal: AbortSignal) {
  let send: ((reply: Envelope) => void) | undefined;
  let previous = '';
  const snapshot = () => ({ colors: colors(owner), lang: document.documentElement.lang });
  const refresh = (): void => {
    const theme = snapshot();
    const next = JSON.stringify(theme);
    if (next === previous) return;
    previous = next;
    send?.({ type: 'theme.changed', theme });
  };
  const media = matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', refresh, { signal });
  const change = new MutationObserver(refresh);
  change.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'lang'],
  });
  signal.addEventListener('abort', () => change.disconnect(), { once: true });
  return {
    bind(reply: (message: Envelope) => void): void {
      send = reply;
    },
    get: snapshot,
  };
}
