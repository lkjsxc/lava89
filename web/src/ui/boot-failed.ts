// The page when its engine cannot be loaded at all (offline with no kept copy, a blocked or half-updated file).
// Nothing else can draw then, so this says so, offers the one thing that helps, and names the build that failed.
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { reloadPage } from '../shared/reload.ts';
import { buildText } from '../views/about-facts.ts';

export function showBootFailed(): void {
  document.body.replaceChildren(
    h(
      'main',
      { class: 'boot-failed', role: 'alert' },
      h('h1', null, t('boot.failed')),
      h('p', { class: 'muted' }, t('boot.failed.d')),
      h('button', { onclick: () => reloadPage('boot-retry') }, t('boot.reload')),
      h('p', { class: 'boot-build' }, `lava89 ${buildText()}`),
    ),
  );
}
