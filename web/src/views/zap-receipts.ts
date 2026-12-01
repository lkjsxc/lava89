import type { Author, ZapReceipt } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { knownPerson, learnPerson } from '../shared/people.ts';
import { displayName, faceButton, nameButton } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export function zapAuthor(pubkey: string, author?: Author): Author {
  return author ? learnPerson(author) : (knownPerson(pubkey) ?? { pubkey, name: '', npub: pubkey });
}

export const zapSats = (amountMsat: string | number): string =>
  new Intl.NumberFormat(getLang(), { maximumFractionDigits: 3 }).format(Number(amountMsat) / 1000);

export function zapReceiptRow(row: ZapReceipt, env: ViewEnv): HTMLElement {
  const sender = row.sender.k === 'public' ? zapAuthor(row.sender.pubkey, row.author) : undefined;
  return h(
    'li',
    { class: 'zap-receipt', 'data-receipt': row.id },
    sender
      ? faceButton(sender, env, 'av xs')
      : h('span', { class: 'av xs zap-anon', 'aria-hidden': true }, icon('user')),
    h(
      'div',
      { class: 'zap-payer' },
      sender ? nameButton(sender, env) : h('span', null, t('zap.anonymous')),
      row.comment ? h('span', { class: 'muted', dir: 'auto' }, row.comment) : null,
    ),
    h('span', { class: 'zap-share' }, t('zap.sats', { amount: zapSats(row.amountMsat) })),
  );
}

export function zapRecipient(env: ViewEnv, author: Author, address?: string): HTMLElement {
  return h(
    'div',
    { class: 'zap-person' },
    faceButton(author, env, 'av'),
    h('bdi', { class: 'zap-recipient-name' }, displayName(author)),
    address ? h('bdi', { class: 'muted zap-address', title: address }, address) : null,
  );
}
