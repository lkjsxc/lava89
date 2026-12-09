import type { AddressQuote, Quote } from '../engine/protocol.ts';
import { openExternal } from '../shared/external-links.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { referenceKind, saysKind } from '../shared/reference-label.ts';
import { quotedArticleCard } from './article-face.ts';
import { hiddenText } from './note-hidden.ts';
import { faceButton, how, nameButton, openAddress, plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';
import { createPress } from './row-pointer.ts';

export function addressQuote(q: Quote, address: AddressQuote, env: ViewEnv): HTMLElement {
  const { bech32, kind } = address;
  const title = `nostr:${bech32}`;
  if (q.state !== 'ok' && q.state !== 'loading') {
    const status =
      q.state === 'muted'
        ? q.reason
          ? hiddenText(q.reason)
          : t('quote.muted')
        : q.state === 'error'
          ? t('ref.error')
          : t('ref.missing');
    return h('div', { class: 'quote muted', title, 'data-address-kind': kind }, status);
  }
  if (kind === 'profile' && q.state === 'loading') {
    return h(
      'div',
      { class: 'quote loading', title, role: 'status', 'data-address-kind': kind },
      t('embed.loading'),
    );
  }
  const open = (e: MouseEvent): void => {
    if (kind === 'profile') {
      if (q.state === 'ok')
        env.open('profile', { pubkey: q.author.pubkey, title: plainName(q.author) }, how(e));
    } else if (kind === 'custom-feed') {
      openAddress(env, bech32, e, address.title);
    } else if (kind === 'napplet') {
      env.open(
        'thread',
        { ...(q.state === 'ok' ? { id: q.id } : { ref: bech32 }), title: address.title },
        how(e),
      );
    } else if (kind === 'article' || kind === 'emoji-set') {
      env.open('thread', { ref: bech32, title: address.title }, how(e));
    } else {
      openExternal(`https://njump.me/${encodeURIComponent(bech32)}`, {
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
      });
    }
  };
  const warning = q.state === 'ok' && q.cw !== undefined && !env.settings.get().showSensitive;
  if (kind === 'article' && q.state === 'ok' && !warning) {
    return quotedArticleCard(address, q.author, open);
  }
  const author = q.author;
  const articleClass = kind === 'article' ? ' aqcard' : '';
  const loadingClass = q.state === 'loading' ? ' loading' : '';
  const actionable = q.state === 'ok' || kind === 'napplet';
  const byline = author
    ? h('div', { class: 'qhead' }, faceButton(author, env, 'av sm'), nameButton(author, env))
    : null;
  const card = h(
    'div',
    {
      class: `quote address-quote${articleClass}${loadingClass}`,
      role: actionable ? 'link' : null,
      tabindex: actionable ? '0' : null,
      title,
      'data-address-kind': kind,
    },
    // An article or an unknown item is its title and author, never "Article · Name" (owner, 2026-12-03 04:59 JST).
    saysKind(kind) ? h('div', { class: 'address-kind' }, referenceKind(kind)) : null,
    warning
      ? h('div', { class: 'clip muted' }, t('note.cw', { reason: q.cw ?? '' }))
      : address.title
        ? h('div', { class: 'address-title clip' }, address.title)
        : null,
    byline,
    kind === 'profile' && !warning
      ? [
          h('div', null, author?.nip05 ?? address.handle ?? author?.npub),
          address.summary ? h('p', null, address.summary) : null,
        ]
      : null,
    kind === 'napplet' && !warning && address.summary
      ? h('div', { class: 'clip faint' }, address.summary)
      : null,
    kind === 'napplet' && !warning
      ? h(
          'button',
          {
            type: 'button',
            class: 'btn primary',
            onclick: (event) => {
              event.stopPropagation();
              env.open('napplet', { ref: bech32, title: address.title });
            },
          },
          t('napplet.open'),
        )
      : null,
  );
  if (actionable) {
    const press = createPress(card, open);
    card.addEventListener('click', (e) => {
      if ((e.target as Element).closest('button, a')) return;
      e.stopPropagation();
      press(e);
    });
    card.addEventListener('keydown', (e) => {
      if (e.target !== card || e.key !== 'Enter') return;
      e.preventDefault();
      open(new MouseEvent('click', e));
    });
  }
  return card;
}
