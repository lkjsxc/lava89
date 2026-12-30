// What did not upload, said once under the pictures: one line per reason however many files share it, with what can
// be done about it. A server choice is offered only where another server can help (owner Post 463361).
import type { Failure } from '../engine/protocol.ts';
import { hostOf } from '../shared/address.ts';
import { h, replaceChildren } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import type { createServerChoice } from './compose-media-servers.ts';
import { uploadFailure } from './failure-words.ts';

export type UploadFail = {
  readonly reason: string;
  /** `server`: another server may take it. `again`: the server is not the cause. `never`: no server will take it. */
  readonly help: 'server' | 'again' | 'never';
  /** Where it was going, once the engine has said so; never a guess. */
  readonly server?: string;
};

const NOT_THE_SERVER = /^(signer-|cancelled$|offline$|signed-out$|read-only$|internal$)/;

export function engineFail(e: Failure | undefined, tried: string | undefined): UploadFail {
  const server = e?.message?.startsWith('https://') && URL.canParse(e.message) ? e.message : tried;
  if (!navigator.onLine) return { reason: t('error.offline'), help: 'again', server };
  const reason = e?.code === 'too-large' && server ? t('upload.overServer') : uploadFailure(e);
  if (e?.code === 'unsupported') return { reason, help: 'never' };
  const again = !e || NOT_THE_SERVER.test(e.code) || (e.code === 'too-large' && !server);
  return { reason, help: again ? 'again' : 'server', server };
}

export function createFailures<T extends { readonly fail?: UploadFail }>(
  servers: ReturnType<typeof createServerChoice>,
  retry: (item: T, server: string | undefined) => void,
  remove: (item: T) => void,
) {
  const el = h('div', { class: 'upfails', 'aria-live': 'polite' });
  let drawn = '';
  const row = (group: readonly T[], fail: UploadFail, all: number): HTMLElement => {
    const { reason, help } = fail;
    const server = fail.server && hostOf(fail.server);
    const n = group.length;
    const what = n < all ? t('upload.failedSome', { n, all }) : t('upload.failed');
    const again = (to: string | undefined): void => {
      for (const item of group) if (item.fail) retry(item, to);
    };
    const other = h('button', { class: 'btn', 'aria-haspopup': 'menu' }, t('upload.other'));
    other.addEventListener('click', () => servers.open(other, fail.server, again));
    const button = (label: string, run: () => void): HTMLElement =>
      h('button', { class: 'btn', onclick: run }, label);
    return h(
      'div',
      { class: 'upfail' },
      h(
        'div',
        { class: 'upwhy' },
        h('div', { class: 'error' }, what),
        h('div', null, server ? `${server}: ${reason}` : reason),
      ),
      h(
        'span',
        { class: 'updo' },
        help === 'never'
          ? button(t('compose.drop'), () => group.forEach(remove))
          : button(t('upload.retry'), () => again(fail.server)),
        help === 'server' ? other : null,
      ),
    );
  };
  return {
    el,
    /** Rebuilt only when what it says changes: another file settling must not move a button under a press. */
    draw(items: readonly T[]): void {
      const groups = new Map<string, T[]>();
      for (const item of items) {
        if (!item.fail) continue;
        const key = JSON.stringify([item.fail.help, item.fail.server, item.fail.reason]);
        groups.set(key, [...(groups.get(key) ?? []), item]);
      }
      const now = JSON.stringify([
        items.length,
        [...groups].map(([k, g]) => [k, g.map((i) => items.indexOf(i))]),
      ]);
      if (now === drawn) return;
      drawn = now;
      replaceChildren(
        el,
        [...groups.values()].map((g) => row(g, g[0]!.fail!, items.length)),
      );
    },
  };
}
