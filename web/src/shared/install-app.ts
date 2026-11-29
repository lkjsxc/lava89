// Installability belongs to the browser; keep the prompt until the reader asks for it.
import { h } from './h.ts';
import { t } from './i18n.ts';

type InstallPrompt = Event & {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};
let prompt: InstallPrompt | undefined;
let installed = false;

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  prompt = event as InstallPrompt;
});
window.addEventListener('appinstalled', () => {
  installed = true;
  prompt = undefined;
});

export const appleMobile = (): boolean =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function runningInstalled(): boolean {
  return (
    installed ||
    Boolean((globalThis as { __LKJSTR_NATIVE__?: boolean }).__LKJSTR_NATIVE__) ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone) ||
    matchMedia('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)')
      .matches
  );
}

function instructions(): void {
  const before = document.activeElement as HTMLElement | null;
  const dialog = h('dialog', { class: 'install-sheet', 'aria-labelledby': 'install-title' });
  const close = h('button', { class: 'btn', onclick: () => dialog.close() }, t('install.close'));
  const steps = appleMobile()
    ? [t('install.iosSafari'), t('install.iosShare'), t('install.iosAdd')]
    : /Android/i.test(navigator.userAgent)
      ? [t('install.androidMenu'), t('install.androidAdd')]
      : [t('install.desktopMenu'), t('install.desktopAdd')];
  dialog.append(
    h('h2', { id: 'install-title' }, t('install.app')),
    h(
      'ol',
      null,
      steps.map((step) => h('li', null, step)),
    ),
    h('div', { class: 'install-actions' }, close),
  );
  dialog.addEventListener(
    'close',
    () => {
      dialog.remove();
      if (before?.isConnected) before.focus({ preventScroll: true });
    },
    { once: true },
  );
  document.body.append(dialog);
  dialog.showModal();
  close.focus();
}

export async function requestInstall(): Promise<void> {
  if (runningInstalled()) return;
  const offered = prompt;
  if (!offered) return instructions();
  prompt = undefined; // a browser prompt can only be used once
  try {
    await offered.prompt();
    await offered.userChoice;
  } catch {
    if (!runningInstalled()) instructions();
  }
}

window.addEventListener(
  'click',
  (event) => {
    if (!runningInstalled()) return;
    const anchor = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]');
    if (!anchor || anchor.hasAttribute('download') || !URL.canParse(anchor.href)) return;
    const url = new URL(anchor.href);
    if (!/^https?:$/.test(url.protocol) || url.origin === location.origin) return;
    anchor.target = '_blank';
    anchor.relList.add('noopener', 'noreferrer');
  },
  true,
);
