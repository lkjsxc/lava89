import type { NappletManifest } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { knownPerson } from '../shared/people.ts';
import { plainName } from '../views/parts.ts';
import type { ViewEnv } from '../views/registry.ts';

export function showNappletAbout(
  env: ViewEnv,
  manifest: NappletManifest,
  title: string,
): () => void {
  const author = knownPerson(manifest.author);
  const label = t('napplet.about');
  const dialog = h('dialog', { class: 'install-sheet napplet-about', 'aria-label': label });
  const before = document.activeElement;
  const close = (): void => {
    dialog.close();
    dialog.remove();
    if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
  };
  const terms = h('dl', null);
  const add = (label: string, value: string | HTMLElement): void => {
    terms.append(h('dt', null, label), h('dd', null, value));
  };
  add(t('napplet.hash'), h('code', null, manifest.hash));
  if (manifest.required.length) add(t('napplet.required'), manifest.required.join(', '));
  if (manifest.optional.length) add(t('napplet.optional'), manifest.optional.join(', '));
  if (manifest.source) {
    const url = URL.canParse(manifest.source) ? new URL(manifest.source) : undefined;
    const link =
      url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
        ? h('a', { href: url.href, target: '_blank', rel: 'noopener noreferrer' }, manifest.source)
        : manifest.source;
    add(t('napplet.source'), link);
  }
  dialog.append(
    h('h2', null, title),
    h(
      'p',
      { class: 'muted napplet-author' },
      t('napplet.author', { author: author ? plainName(author) : manifest.author }),
    ),
    h('p', { class: 'napplet-description' }, manifest.description),
    terms,
    h(
      'div',
      { class: 'install-actions' },
      h('button', { type: 'button', class: 'btn', onclick: close }, t('install.close')),
    ),
  );
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  env.layer.append(dialog);
  dialog.showModal();
  return close;
}
