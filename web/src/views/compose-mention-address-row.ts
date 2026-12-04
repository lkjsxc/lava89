import type { Author, Mention } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { avatar, plainName } from './parts.ts';
import { personAddresses } from './person-address.ts';

type State = { mentions?: Mention[] };
type AddressItem = { author?: Author };

export function addressRows(
  text: string,
  items: ReadonlyMap<string, AddressItem>,
  state: State,
  changed: () => void,
): HTMLElement[] {
  const addresses = personAddresses(text).slice(0, 32);
  const groups = new Map<string, { ref: string; author?: Author; ranges: Mention[] }>();
  for (const [ref, { author }] of items) {
    const key = author?.pubkey ?? ref;
    const group = groups.get(key) ?? { ref, author, ranges: [] };
    if (author)
      for (const a of addresses.filter((a) => a.bech32 === ref))
        group.ranges.push({
          start: a.from,
          end: a.from + a.text.length,
          label: a.text,
          pubkey: author.pubkey,
        });
    groups.set(key, group);
  }
  return [...groups.values()].map(({ ref, author, ranges }) => {
    const selected = (state.mentions ?? []).some(
      (m) => !m.label.startsWith('@') && ranges.some((r) => r.pubkey === m.pubkey),
    );
    const name = author?.name.trim() ? plainName(author) : `${ref.slice(0, 9)}…${ref.slice(-4)}`;
    return h(
      'div',
      { class: 'mention-address muted' },
      author ? avatar(author, 'av xs') : h('span', { class: 'av xs', 'aria-hidden': 'true' }),
      h('span', { class: 'clip mention-address-name', title: name }, name),
      h(
        'span',
        { class: selected ? 'mention-address-status on' : 'mention-address-status' },
        ' · ',
        t(selected ? 'mention.notified' : 'mention.linkOnly'),
      ),
      h(
        'button',
        {
          class: 'lnk mention-address-toggle',
          'aria-pressed': selected,
          type: 'button',
          disabled: !author,
          onpointerdown: (e) => e.preventDefault(),
          onclick: () => {
            const keep = (state.mentions ?? []).filter(
              (m) => m.label.startsWith('@') || m.pubkey !== author?.pubkey,
            );
            state.mentions = selected ? keep : [...keep, ...ranges];
            changed();
          },
        },
        t(selected ? 'mention.remove' : 'mention.add'),
      ),
    );
  });
}
