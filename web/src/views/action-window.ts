import type { Engine } from '../engine/client.ts';
import type { ActionWindowEntry } from '../engine/client-action-window.ts';
import { h, syncChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { sentenceName } from '../shared/names.ts';
import type { Host } from '../wm/host.ts';
import { avatar } from './avatars.ts';
import { failureReason } from './failure-words.ts';
import { keepClear } from './notice-place.ts';
import { plainName } from './parts.ts';

export function mountActionWindows(
  host: Pick<Host, 'root' | 'layer'>,
  engine: Pick<Engine, 'actionWindows' | 'accounts'>,
) {
  const windows = engine.actionWindows;
  if (!windows) return () => {};
  const stack = h('div', { class: 'action-windows', hidden: true });
  const cells = new Map<string, ReturnType<typeof cell>>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const scope = new AbortController();

  // The tile the newest change was made in. The notices stay there while the reader goes on elsewhere: following the
  // focus put them over the composer the reader had turned to (owner Post 437836).
  let origin: string | undefined;
  const seen = new WeakSet<HTMLElement>();
  const position = (): void => {
    const tile = origin
      ? host.root.querySelector(`.pane[data-pane="${CSS.escape(origin)}"]:not(.min) > .body`)
      : null;
    const pane = tile?.getBoundingClientRect();
    if (pane?.width) {
      const area = host.layer.getBoundingClientRect();
      stack.style.left = `${pane.left - area.left + pane.width / 2}px`;
      stack.style.bottom = `${area.bottom - pane.bottom + 20}px`;
      stack.style.maxWidth = `${Math.max(0, pane.width - 24)}px`;
    } else for (const prop of ['left', 'bottom', 'max-width']) stack.style.removeProperty(prop);
    for (const el of keepClear(stack, host.root)) {
      if (seen.has(el)) continue;
      seen.add(el);
      resize.observe(el); // a line about delivery can appear under a notice that stays
    }
  };
  const resize = new ResizeObserver(() => {
    if (!stack.hidden) position();
  });

  function cell(entry: ActionWindowEntry) {
    const label = h('span', { role: 'status' });
    const why = h('span', { class: 'action-window-why', role: 'status' });
    const face = h('span', { class: 'action-window-face' });
    const button = h('button', {
      type: 'button',
      class: 'lnk',
      onclick: () =>
        entry.phase === 'failed' ? windows?.retry(entry.req) : windows?.cancel(entry.req),
    });
    const close = h(
      'button',
      { type: 'button', class: 'lnk', onclick: () => windows?.dismiss(entry.req) },
      t('fdrop.close'),
    );
    const countdown = h('span', { class: 'action-window-countdown' });
    const failed = entry.phase === 'failed';
    const el = h(
      'div',
      { class: 'toast undo', 'data-action-phase': entry.phase },
      face,
      h('span', { class: 'action-window-text' }, label, failed ? why : null),
      failed ? close : null,
      button,
      countdown,
    );
    return {
      el,
      face,
      label,
      why,
      button,
      countdown,
      phase: entry.phase,
      author: undefined as object | undefined,
    };
  }

  const draw = (): void => {
    clearTimeout(timer);
    const rows = windows.rows.get().slice(0, 3);
    stack.hidden = rows.length === 0;
    if (stack.hidden) stack.remove();
    else if (!stack.parentElement) host.layer.append(stack);
    for (const req of cells.keys()) if (!rows.some((row) => row.req === req)) cells.delete(req);
    const now = Date.now();
    const newest = rows[0];
    if (newest?.phase === 'pending' && !cells.has(newest.req))
      origin = host.root.querySelector<HTMLElement>('.pane.cur')?.dataset.pane;
    const account = engine.accounts.get();
    const nodes = rows.map((entry) => {
      let row = cells.get(entry.req);
      if (!row || row.phase !== entry.phase) {
        row = cell(entry);
        cells.set(entry.req, row);
      }
      // Whose change it is stays said through every phase, sending, saved or failed, while another account is in
      // use: a follow made as one account must not read as the other's (owner Post 258300).
      const author =
        entry.account === account.active
          ? undefined
          : account.accounts.find((a) => a.author.pubkey === entry.account)?.author;
      if (author !== row.author) {
        row.author = author;
        row.face.replaceChildren(...(author ? [avatar(author, 'av xs')] : []));
        row.face.title = author ? plainName(author) : '';
      }
      const vars = { target: sentenceName(entry.label.target ?? '') || t('actionWindow.thread') };
      const text =
        entry.phase === 'cancelled'
          ? t('actionWindow.cancelled')
          : entry.phase === 'failed'
            ? t(`actionWindow.failed.${entry.label.verb}`, vars)
            : t(`actionWindow.${entry.label.verb}`, vars);
      if (row.label.textContent !== text) row.label.textContent = text;
      const why = entry.phase === 'failed' ? failureReason(entry.error) : '';
      if (row.why.textContent !== why) row.why.textContent = why;
      const secs = entry.phase === 'pending' ? Math.ceil((entry.deadline - now) / 1000) : 0;
      row.button.hidden = entry.phase !== 'failed' && secs <= 0;
      // After its countdown the notice says what happens next: sending, then saved (on how many relays) or failed.
      const after =
        entry.phase === 'saved'
          ? entry.relays > 1
            ? t('actionWindow.savedOn', { n: entry.relays })
            : entry.relays === 1
              ? t('actionWindow.savedOne')
              : t('actionWindow.saved')
          : entry.phase === 'sending' || (entry.phase === 'pending' && secs <= 0)
            ? t('actionWindow.sending')
            : '';
      row.countdown.hidden = secs <= 0 && !after;
      const button = entry.phase === 'failed' ? t('actionWindow.retry') : t('actionWindow.cancel');
      const time = secs > 0 ? t('actionWindow.time', { seconds: secs }) : after;
      if (row.button.textContent !== button) row.button.textContent = button;
      if (row.countdown.textContent !== time) row.countdown.textContent = time;
      return row.el;
    });
    syncChildren(stack, nodes);
    if (rows.length) position();
    // Ordinary toasts (an account switch says which account is now in use) rise above these notices, not under them.
    if (rows.length)
      host.layer.style.setProperty('--action-windows-lift', `${stack.offsetHeight + 6}px`);
    else host.layer.style.removeProperty('--action-windows-lift');
    if (rows.some((entry) => entry.phase === 'pending' && entry.deadline > now))
      timer = setTimeout(draw, 180);
  };

  const offRows = windows.rows.subscribe(draw);
  const offAccounts = engine.accounts.subscribe(draw);
  resize.observe(host.root);
  // A press or a key can switch the tab or the workspace under the notices.
  const again = (): void => {
    if (!stack.hidden) requestAnimationFrame(position);
  };
  for (const kind of ['click', 'focusin', 'keyup'])
    window.addEventListener(kind, again, { signal: scope.signal });
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat) return;
      const entry = windows.rows
        .get()
        .find((row) => row.phase === 'pending' && row.deadline > Date.now());
      if (entry) {
        event.preventDefault();
        windows.cancel(entry.req);
      }
    },
    { signal: scope.signal },
  );
  draw();
  return () => {
    scope.abort();
    offRows();
    offAccounts();
    resize.disconnect();
    clearTimeout(timer);
    stack.remove();
    host.layer.style.removeProperty('--action-windows-lift');
  };
}
