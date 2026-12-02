// Deleting a file of one's own note from the server that holds it (owner, 2026-12-02), from the note's "…" menu.
// One sheet walks the steps: which file (a picture of each, when there are several), what exactly happens, the
// request, and what the server said. A signed note cannot change: it stays, still linking to the address, and
// every other copy (other servers, mirrors, caches) is left alone; the sheet says so before and after. Only `ok`
// is ever called deleted. Protocol, signing and HTTP belong to the engine (`client-media-delete.ts`).
import {
  deleteMedia,
  inspectMediaDelete,
  type MediaDeleteCapability,
  type MediaDeleteEligibility,
  type MediaDeleteResult,
  mediaDeleteCapability,
} from '../engine/client-media-delete.ts';
import type { Media, NoteRow, ServerRow } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { loadImage, mediaSource } from '../shared/media-source.ts';
import type { MenuItem } from '../wm/menus.ts';
import { retireImage } from './image-retirement.ts';
import { watchList } from './lists.ts';
import { toast } from './parts.ts';
import type { ViewEnv } from './registry.ts';

type Server = Pick<ServerRow, 'url' | 'protocol'>;

/** Whether `m` may be deletable once the account's media-server list is known: eligible now, or a hashed file on a
 * host only that list can vouch for. */
const possible = (e: MediaDeleteEligibility): boolean =>
  e.eligible || (e.reason === 'unsupported-host' && !!e.sha256);

const capabilityKey = (c: MediaDeleteCapability): Key =>
  c === 'loading'
    ? 'mdel.cap.loading'
    : c === 'failed'
      ? 'mdel.cap.failed'
      : c === 'locked'
        ? 'account.locked.toast'
        : c === 'read-only'
          ? 'error.read-only'
          : 'error.signed-out';

/** The "…" menu entry, or nothing. Drawn only on a note of the account that is active now (another account's note,
 * even one marked own, cannot be deleted from its host by this signer) and only when at least one of its files
 * could be deleted: an entry that can only ever fail would promise what it cannot do. Drawn off, saying why, while
 * the account cannot sign. */
export function mediaDeleteItem(row: NoteRow, env: ViewEnv): MenuItem | null {
  const me = env.engine.me();
  if (!row.mine.own || !me || row.author.pubkey !== me) return null;
  if (!row.media.some((m) => possible(inspectMediaDelete(m)))) return null;
  const capability = mediaDeleteCapability(env.engine);
  const off = capability !== 'writable';
  return {
    label: t('mdel.menu'),
    danger: !off,
    off,
    sep: true,
    run: () =>
      off ? void toast(env.layer, t(capabilityKey(capability))) : openMediaDelete(env, row),
  };
}

const reasonKey = (e: MediaDeleteEligibility): Key =>
  e.reason === 'no-hash'
    ? 'mdel.why.noHash'
    : e.reason === 'invalid-url'
      ? 'mdel.why.address'
      : 'mdel.why.host';

/** The sheet. Returns what closes it. */
export function openMediaDelete(env: ViewEnv, row: NoteRow): () => void {
  const account = env.engine.me();
  const media = row.media;
  let servers: readonly Server[] = [];
  const inspect = (m: Media): MediaDeleteEligibility => inspectMediaDelete(m, servers);
  const before = document.activeElement as HTMLElement | null;
  const dialog = h('dialog', { class: 'install-sheet mdel-sheet' });
  let releases: (() => void)[] = []; // the pictures shown
  let fresh: (() => void)[] = []; // the pictures of the step being drawn
  let busy = false;
  let step: 'pick' | 'confirm' | 'done' = 'pick';
  let chosen: Media | undefined;
  const close = (): void => {
    if (!busy && dialog.open) dialog.close();
  };
  const button = (label: string, run: () => void, cls = 'btn'): HTMLButtonElement =>
    h('button', { class: cls, type: 'button', onclick: run }, label);
  const picture = (m: Media, cls: string): HTMLElement => {
    const box = h('span', { class: `mdel-pic ${cls}` });
    const src = m.thumb ?? (m.type === 'image' ? m.url : undefined);
    if (src && mediaSource(src)) {
      const img = h('img', { alt: m.alt ?? '', decoding: 'async' });
      box.append(img);
      const release = loadImage(img, src, () => box.replaceChildren(icon('image')), undefined, {
        class: 'media',
        slot: 'note-image',
        view: env.instance,
        lane: 'Unknown',
      });
      fresh.push(() => retireImage(img, release));
    } else box.append(icon(m.type === 'image' ? 'image' : 'play'));
    return box;
  };
  const draw = (...children: (Node | null)[]): void => {
    for (const release of releases) release();
    releases = fresh;
    fresh = [];
    dialog.replaceChildren(...children.filter((c): c is Node => c !== null));
  };

  const pick = (): void => {
    step = 'pick';
    const cells = media.map((m, i) => {
      const e = inspect(m);
      const cell = h(
        'button',
        {
          class: 'mdel-cell',
          type: 'button',
          disabled: !e.eligible,
          'aria-label': `${i + 1} / ${media.length} · ${e.host ?? ''}`,
          onclick: () => confirm(m),
        },
        picture(m, ''),
        h('span', { class: 'mdel-host clip' }, e.host ?? '—'),
        e.eligible ? null : h('span', { class: 'mdel-why' }, t(reasonKey(e))),
      );
      return cell;
    });
    draw(
      h('h2', null, t('mdel.pick.title')),
      h('p', { class: 'mdel-lead muted' }, t('mdel.pick.lead')),
      h('div', { class: 'mdel-grid' }, cells),
      h('div', { class: 'install-actions' }, button(t('sheet.cancel'), close)),
    );
    dialog.querySelector<HTMLButtonElement>('.mdel-cell:enabled')?.focus();
  };

  const confirm = (m: Media): void => {
    step = 'confirm';
    chosen = m;
    const e = inspect(m);
    const host = e.host ?? '';
    const yes = button(t('mdel.confirm.yes', { host }), () => void send(m), 'btn danger');
    const back = media.length > 1 ? button(t('mdel.back'), pick) : null;
    draw(
      h('h2', null, t('mdel.confirm.title', { host })),
      h('div', { class: 'mdel-one' }, picture(m, 'big'), h('span', { class: 'mdel-host' }, host)),
      h(
        'ul',
        { class: 'mdel-facts' },
        h('li', null, t('mdel.fact.only', { host })),
        h('li', null, t('mdel.fact.note')),
        h('li', null, t('mdel.fact.copies')),
        h('li', null, t('mdel.fact.shared', { host })),
      ),
      h(
        'div',
        { class: 'install-actions confirm-actions' },
        yes,
        back,
        button(t('sheet.cancel'), close),
      ),
    );
    // A mis-tap must not delete: the keyboard starts on Cancel.
    dialog.querySelector<HTMLButtonElement>('.install-actions .btn:last-child')?.focus();
  };

  const send = async (m: Media): Promise<void> => {
    if (busy) return;
    // The file and the account were fixed when this was shown; both are checked again before anything is sent.
    const e = inspect(m);
    const capability = mediaDeleteCapability(env.engine);
    if (env.engine.me() !== account) return result({ key: 'changed', host: e.host });
    if (capability !== 'writable') return result({ key: 'account', host: e.host, capability });
    if (!e.eligible) return result({ key: 'unsupported', host: e.host });
    busy = true;
    dialog.classList.add('busy');
    const yes = dialog.querySelector<HTMLButtonElement>('.btn.danger');
    for (const b of dialog.querySelectorAll<HTMLButtonElement>('button')) b.disabled = true;
    if (yes) yes.textContent = t('mdel.working', { host: e.host ?? '' });
    let said: Said;
    try {
      said = sayResult(await deleteMedia(env.engine, m), e.host);
    } catch {
      said = { key: 'failed', host: e.host }; // no answer is no deletion, nor proof of none
    }
    busy = false;
    dialog.classList.remove('busy');
    if (dialog.open) result(said);
    else toast(env.layer, saidTitle(said));
  };

  const result = (said: Said): void => {
    step = 'done';
    draw(
      h(
        'h2',
        { class: said.key === 'deleted' ? 'mdel-ok' : null },
        said.key === 'deleted' ? icon('check') : null,
        saidTitle(said),
      ),
      h('p', { class: 'mdel-lead' }, saidText(said)),
      said.httpStatus ? h('p', { class: 'mdel-code muted' }, `HTTP ${said.httpStatus}`) : null,
      h('div', { class: 'install-actions' }, button(t('mdel.close'), close, 'btn primary')),
    );
    dialog.querySelector<HTMLButtonElement>('.btn.primary')?.focus();
  };

  // The account's own media servers can vouch for an address only they know; drawn again only when that changes
  // what can be chosen.
  const eligibility = (): string => media.map((m) => inspect(m).eligible).join();
  let shown = eligibility();
  const offServers = watchList(env, 'media-servers', (rows) => {
    servers = rows.filter((r): r is ServerRow => r.kind === 'server');
    const now = eligibility();
    if (now === shown || busy) return;
    shown = now;
    if (step === 'pick') pick();
    else if (step === 'confirm' && chosen && !inspect(chosen).eligible) pick();
  });
  dialog.addEventListener('cancel', (e) => void (busy && e.preventDefault()));
  dialog.addEventListener('click', (e) => void (e.target === dialog && close()));
  dialog.addEventListener(
    'close',
    () => {
      offServers();
      for (const release of releases.splice(0)) release();
      dialog.remove();
      if (before?.isConnected) before.focus({ preventScroll: true });
    },
    { once: true },
  );
  document.body.append(dialog);
  dialog.showModal();
  const eligible = media.filter((m) => inspect(m).eligible);
  if (media.length === 1 && eligible[0]) confirm(eligible[0]);
  else pick();
  return close;
}

/** What the sheet says after a request, or after a recheck that stopped one. */
export type Said = {
  key:
    | 'deleted'
    | 'notFound'
    | 'unauthorized'
    | 'unsupported'
    | 'rateLimited'
    | 'signer'
    | 'account'
    | 'changed'
    | 'failed';
  host: string | null;
  capability?: MediaDeleteCapability;
  httpStatus?: number;
};

/** Every engine status in words. Only `ok` (the host's own 200 or 204) is called deleted. */
export function sayResult(r: MediaDeleteResult, fallbackHost: string | null): Said {
  const host = r.host ?? fallbackHost;
  const base = { host, ...(r.httpStatus ? { httpStatus: r.httpStatus } : {}) };
  if (r.ok) return { ...base, key: 'deleted' };
  switch (r.status) {
    case 'not-found':
      return { ...base, key: 'notFound' };
    case 'unauthorized':
      return { ...base, key: 'unauthorized' };
    case 'unsupported':
      return { ...base, key: 'unsupported' };
    case 'rate-limited':
      return { ...base, key: 'rateLimited' };
    case 'signer-rejected':
      return { ...base, key: 'signer' };
    case 'signed-out':
    case 'read-only':
    case 'locked':
    case 'loading':
      return { ...base, key: 'account', capability: r.status };
    default:
      return { ...base, key: 'failed' }; // 'failed', or 'deleted' without ok
  }
}

export const saidTitle = (s: Said): string => t(`mdel.r.${s.key}` as Key, { host: s.host ?? '' });
export const saidText = (s: Said): string =>
  s.key === 'account'
    ? `${t(capabilityKey(s.capability ?? 'signed-out'))} ${t('mdel.r.account.text')}`
    : t(`mdel.r.${s.key}.text` as Key, { host: s.host ?? '' });
