import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { pressed } from '../shared/keys.ts';
import type { ViewEnv } from '../views/registry.ts';
import { pastedNapplet } from './napplet-catalog.ts';

export function createNappletPaste(env: ViewEnv): HTMLElement {
  const reference = h('input', {
    type: 'search',
    class: 'wide',
    placeholder: t('napplet.input'),
    'aria-label': t('napplet.input'),
  });
  const openPasted = (): void => {
    const ref = pastedNapplet(reference.value);
    if (ref) env.open('napplet', { ref });
    else {
      reference.setCustomValidity(t('napplet.missing'));
      reference.reportValidity();
    }
  };
  reference.addEventListener('input', () => reference.setCustomValidity(''));
  reference.addEventListener('keydown', (e) => void (pressed(e, 'launcherPick') && openPasted()));
  return h(
    'div',
    { class: 'napplet-open' },
    reference,
    h('button', { type: 'button', class: 'btn', onclick: openPasted }, t('napplets.openAddress')),
  );
}
