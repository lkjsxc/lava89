import { h } from './h.ts';

type NativeWindow = Window & {
  __LAVA89_OPEN_EXTERNAL__?: (url: string) => Promise<void>;
};

export const externalAttrs = { target: '_blank', rel: 'noopener noreferrer' };

function externalHttp(value: string): URL | undefined {
  if (!URL.canParse(value)) return;
  const url = new URL(value);
  if (
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    url.origin !== location.origin &&
    !url.username &&
    !url.password
  )
    return url;
}

function nativeOpen(url: URL): boolean {
  const opener = (window as NativeWindow).__LAVA89_OPEN_EXTERNAL__;
  if (!opener) return false;
  void opener(url.href).catch((error: unknown) =>
    console.error('External link opener failed', error),
  );
  return true;
}

export function openExternal(value: string, input?: MouseEventInit & { middle?: boolean }): void {
  const url = externalHttp(value);
  if (!url || nativeOpen(url)) return;
  if (!input?.middle && !input?.ctrlKey && !input?.metaKey && !input?.shiftKey && !input?.altKey) {
    window.open(url.href, '_blank', 'noopener,noreferrer');
    return;
  }
  const link = h('a', { href: url.href, ...externalAttrs });
  const mac = /Mac/.test(navigator.platform);
  link.dispatchEvent(
    new MouseEvent('click', {
      ...input,
      ctrlKey: input?.ctrlKey || (input?.middle && !mac),
      metaKey: input?.metaKey || (input?.middle && mac),
    }),
  );
}

export function installExternalLinks(target: Window): void {
  const activate = (event: MouseEvent): void => {
    if (event.defaultPrevented || event.button !== (event.type === 'auxclick' ? 1 : 0)) return;
    const anchor = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]');
    if (!anchor || anchor.hasAttribute('download')) return;
    const url = externalHttp(anchor.href);
    if (!url) return;
    anchor.target = externalAttrs.target;
    anchor.relList.add('noopener', 'noreferrer');
    // Activate generic tags during capture so a note update cannot drop the tap.
    if (nativeOpen(url)) {
      event.preventDefault();
    } else if (
      event.type === 'click' &&
      anchor.hasAttribute('data-external-activate') &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey
    ) {
      event.preventDefault();
      window.open(url.href, '_blank', 'noopener,noreferrer');
    }
  };
  target.addEventListener('click', activate, true);
  target.addEventListener('auxclick', activate, true);
}
