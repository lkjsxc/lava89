// A small yes/no sheet in the app's existing dialog face (the install sheet): the native dialog owns focus and Escape.
// Used where one mis-tap would change something public (Pin, Unpin). Cancel is the default focus.
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';

/** Resolves true only when the reader presses `yes`; Cancel, Escape and a press on the backdrop resolve false. */
export function confirmSheet(question: string, yes: string): Promise<boolean> {
  const before = document.activeElement as HTMLElement | null;
  const dialog = h('dialog', { class: 'install-sheet confirm-sheet', 'aria-label': question });
  let answer = false;
  const cancel = h('button', { class: 'btn', onclick: () => dialog.close() }, t('sheet.cancel'));
  const ok = h(
    'button',
    {
      class: 'btn primary',
      onclick: () => {
        answer = true;
        dialog.close();
      },
    },
    yes,
  );
  dialog.append(
    h('h2', null, question),
    h('div', { class: 'install-actions confirm-actions' }, ok, cancel),
  );
  dialog.addEventListener('click', (e) => void (e.target === dialog && dialog.close()));
  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        dialog.remove();
        if (before?.isConnected) before.focus({ preventScroll: true });
        resolve(answer);
      },
      { once: true },
    );
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  });
}
