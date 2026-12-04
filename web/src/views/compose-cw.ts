// The composer's content warning and optional reason. An empty reason still carries a warning.
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';

export type Warning = {
  readonly button: HTMLElement;
  readonly row: HTMLElement;
  /** Shows what a draft carries: on with its reason, or off (`undefined`). */
  set(cw: string | undefined): void;
};

export function createWarning(state: { cw?: string }, save: () => void, back: () => void): Warning {
  const reason = h('input', {
    type: 'text',
    maxlength: 200,
    placeholder: t('compose.cwReason'),
    'aria-label': t('compose.cwReason'),
  });
  const button = h('button', { type: 'button', class: 'icon cw-toggle' }, icon('warn'));
  const remove = h(
    'button',
    { type: 'button', class: 'x', 'aria-label': t('compose.cwRemove') },
    '×',
  );
  const row = h(
    'div',
    { class: 'ccw' },
    h('span', { class: 'ccw-label' }, icon('warn'), t('compose.cw')),
    reason,
    remove,
  );
  const set = (cw: string | undefined): void => {
    const on = cw !== undefined;
    const label = t(on ? 'compose.cwOn' : 'compose.cwOff');
    state.cw = cw;
    row.hidden = !on;
    if (reason.value !== (cw ?? '')) reason.value = cw ?? '';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(on));
  };
  const turnOff = (): void => {
    set(undefined);
    save();
    back();
  };
  button.addEventListener('click', () => {
    if (state.cw !== undefined) return turnOff();
    set('');
    save();
    reason.focus({ preventScroll: true });
  });
  remove.addEventListener('click', turnOff);
  reason.addEventListener('input', () => ((state.cw = reason.value), save()));
  set(state.cw);
  return { button, row, set };
}
