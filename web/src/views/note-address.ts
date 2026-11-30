import type { AddressQuote, Quote } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { referenceKind } from '../shared/reference-label.ts';
import { quotedArticleCard } from './article-face.ts';
import { hiddenText } from './note-hidden.ts';
import { faceButton, how, nameButton, openAddress } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export function addressQuote(q: Quote, address: AddressQuote, env: ViewEnv): HTMLElement {
  const { bech32, kind } = address;
  const open = (e: MouseEvent): void => {
    if (kind === 'custom-feed') {
      openAddress(env, bech32, e, address.title);
    } else if (kind === 'article' || kind === 'emoji-set') {
      env.open('thread', { ref: bech32, title: address.title }, how(e));
    } else {
      window.open(
        `https://njump.me/${encodeURIComponent(bech32)}`,
        '_blank',
        'noopener,noreferrer',
      );
    }
  };
  const warning = q.state === 'ok' && q.cw !== undefined && !env.settings.get().showSensitive;
  if (kind === 'article' && q.state === 'ok' && !warning) {
    return quotedArticleCard(address, q.author, open);
  }
  const author = q.author;
  const status =
    q.state === 'ok' || q.state === 'loading'
      ? null
      : q.state === 'muted'
        ? q.reason
          ? hiddenText(q.reason)
          : t('quote.muted')
        : q.state === 'error'
          ? t('ref.error')
          : t('ref.missing');
  const byline = author
    ? h('div', { class: 'qhead' }, faceButton(author, env, 'av sm'), nameButton(author, env))
    : null;
  const card = h(
    'div',
    {
      class: `quote address-quote${kind === 'article' ? ' aqcard' : ''}${status ? ' muted' : ''}`,
      role: q.state === 'ok' ? 'link' : null,
      tabindex: q.state === 'ok' ? '0' : null,
      title: `nostr:${bech32}`,
    },
    status
      ? h('div', {}, status)
      : [
          h('div', { class: 'address-kind' }, referenceKind(kind)),
          warning
            ? h('div', { class: 'clip muted' }, t('note.cw', { reason: q.cw ?? '' }))
            : address.title
              ? h('div', { class: 'address-title clip' }, address.title)
              : null,
          byline,
        ],
  );
  if (q.state === 'ok') {
    card.addEventListener('click', (e) => {
      if ((e.target as Element).closest('button, a') || String(getSelection())) return;
      e.stopPropagation();
      open(e);
    });
    card.addEventListener('keydown', (e) => {
      if (e.target !== card || e.key !== 'Enter') return;
      e.preventDefault();
      open(new MouseEvent('click', { shiftKey: e.shiftKey }));
    });
  }
  return card;
}
