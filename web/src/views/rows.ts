// The rows that are not notes: a profile's header, a person in a list, a notification.
import type { PersonRow, ProfileRow } from '../engine/protocol.ts';
import { attribute, moreText } from '../shared/attribution.ts';
import { countText, dayOf } from '../shared/format.ts';
import { h } from '../shared/h.ts';
import { getLang, type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import { cutName, HEADED } from '../shared/names.ts';
import { openMenu } from '../wm/menus.ts';
import { ability, abilityText, able } from './can.ts';
import { headerAvatar, headerBanner } from './header-media.ts';
import { act } from './note-actions.ts';
import {
  copy,
  displayName,
  faceButton,
  how,
  nameButton,
  plainName,
  saidName,
  segments,
  unnamed,
} from './parts.ts';
import { editable } from './profile-edit.ts';
import { profileName } from './profile-name.ts';
import { petnameEditor, petnameProfileName } from './profile-petname.ts';
import type { ViewEnv } from './registry.ts';
import { openTheirHome } from './their-home.ts';
import { openZapTab } from './zap-route.ts';

function followButton(env: ViewEnv, pubkey: string, followed: boolean): HTMLElement {
  // Signed out or read-only, the button is drawn off; a press says why (`act`).
  const can = ability(env.engine);
  return h(
    'button',
    {
      class: can !== 'ok' ? 'btn off' : followed ? 'btn' : 'btn primary',
      'aria-disabled': can !== 'ok' ? true : null,
      title: can !== 'ok' ? abilityText(can) : null,
      onclick: (e) => (
        e.stopPropagation(), void act(env, (as) => ({ a: 'follow', as, pubkey, on: !followed }))
      ),
    },
    t(followed ? 'profile.unfollow' : 'profile.follow'),
  );
}

/** The header of a profile. It is the first row of the list, so it scrolls away with the notes. */
export function renderProfile(row: ProfileRow, env: ViewEnv): HTMLElement {
  const a = row.author;
  const [name, nameMore] = profileName(a, env);
  const can = ability(env.engine);
  const lang = getLang();
  const petname = petnameEditor(row, env);
  // A count is shown once it is known. Absent, or a lower bound of nothing ("0+"), is not a count: the label
  // stands alone (it still opens the list) and the number takes its place when it arrives.
  const stat = (kind: string | null, n: number | undefined, label: Key): HTMLElement | null => {
    const partial = kind === 'following' || kind === 'followers' ? false : row.partial;
    const known = typeof n === 'number' && !(n === 0 && partial);
    if (!known && !kind) return null;
    const inner = known ? [h('b', null, countText(n, partial, lang)), ' ', t(label)] : [t(label)];
    return kind
      ? h(
          'button',
          {
            class: 'stat',
            onclick: (e) =>
              env.open(
                kind,
                { pubkey: a.pubkey, title: `${plainName(a)} · ${t(label)}` },
                how(e as MouseEvent),
              ),
          },
          inner,
        )
      : h('span', { class: 'stat' }, inner);
  };
  const known = row.knownFollowers;
  const who = known && attribute(known.actors, known.others);
  const zap = (event: MouseEvent): void =>
    openZapTab(
      env,
      event.currentTarget as HTMLElement,
      { k: 'profile', pubkey: a.pubkey },
      a,
      event,
      row.lud16,
    );
  const banner = headerBanner(row.banner, env, t('media.profileBanner', { name: saidName(a) }));
  return h(
    'section',
    { class: unnamed(a) ? 'profile pending' : 'profile' },
    banner,
    h(
      'div',
      { class: 'phead' },
      headerAvatar(a, 'av xl', env, (author) =>
        t('media.profilePicture', { name: saidName(author) }),
      ),
      h(
        'div',
        { class: 'pbtns' },
        row.self ? null : followButton(env, a.pubkey, row.followed),
        row.self
          ? null
          : h(
              'button',
              {
                class: 'btn profile-zap',
                type: 'button',
                onclick: (e) => zap(e as MouseEvent),
                onauxclick: (e) => void ((e as MouseEvent).button === 1 && zap(e as MouseEvent)),
              },
              icon('zap'),
              t('act.zap'),
            ),
        editable(row, env)
          ? h(
              'button',
              {
                class: can === 'ok' ? 'btn' : 'btn off',
                'data-f': 'edit-profile',
                'aria-disabled': can === 'ok' ? null : true,
                title: abilityText(can) || null,
                onclick: (e) =>
                  able(env) &&
                  env.open(
                    'profile-edit',
                    { pubkey: a.pubkey, title: t('view.profile-edit') },
                    { from: e.currentTarget as HTMLElement },
                  ),
              },
              t('profile.edit'),
            )
          : null,
        (env.engine.info.get()?.version ?? 0) >= 5
          ? h(
              'button',
              {
                class: 'icon',
                'aria-label': t('act.more'),
                onclick: (e) =>
                  openMenu(env.layer, e.currentTarget as HTMLElement, [
                    ...(petname.item ? [petname.item] : []),
                    { label: t('home.openTheirs'), run: () => openTheirHome(env, a) },
                    {
                      label: t('view.rhythm'),
                      run: () =>
                        env.open('rhythm', {
                          pubkey: a.pubkey,
                          title: `${plainName(a)} · ${t('view.rhythm')}`,
                        }),
                    },
                    ...((env.engine.info.get()?.version ?? 0) >= 24
                      ? [
                          {
                            label: t('napplets.theirs'),
                            run: () =>
                              env.open('napplets', {
                                author: a.pubkey,
                                title: t('napplets.home'),
                              }),
                          },
                        ]
                      : []),
                  ]),
              },
              icon('more'),
            )
          : null,
      ),
    ),
    h(
      'h1',
      { class: 'pname' },
      name,
      a.bot ? h('span', { class: 'badge' }, t('note.bot')) : null,
      row.followsYou ? h('span', { class: 'badge' }, t('profile.followsYou')) : null,
    ),
    nameMore,
    petnameProfileName(a)
      ? h(
          'div',
          { class: 'muted' },
          t('petname.profile', { name: cutName(petnameProfileName(a), HEADED) }),
        )
      : null,
    a.nip05
      ? h(
          'div',
          { class: a.verified ? 'nip ok' : 'nip', title: a.nip05 },
          a.verified ? icon('check') : null,
          h('span', null, a.nip05),
        )
      : null,
    a.npub
      ? h(
          'button',
          {
            class: 'npub',
            title: `${a.npub}\n${t('profile.copyNpub')}`,
            onclick: () => void copy(env, a.npub),
          },
          a.npub,
        )
      : null,
    petname.host,
    h('div', { class: 'about' }, segments(row.about, env)),
    h(
      'div',
      { class: 'pmeta muted' },
      row.website
        ? h(
            'a',
            { href: row.website, target: '_blank', rel: 'noopener noreferrer', title: row.website },
            row.website.replace(/^https?:\/\//, ''),
          )
        : null,
      row.lud16 ? h('span', null, icon('zap'), row.lud16) : null,
      row.since ? h('span', null, t('profile.since', { date: dayOf(row.since) })) : null,
    ),
    h(
      'div',
      { class: 'pstats' },
      stat('following', row.following, 'profile.following'),
      stat('followers', row.followers, 'profile.followers'),
      stat(null, row.notes, 'profile.notes'),
    ),
    known && who
      ? h(
          'div',
          { class: 'known muted' },
          known.actors.map((k) => faceButton(k, env, 'av xs')),
          h(
            'span',
            null,
            t('profile.known', {
              names: saidName(who.named) + moreText(who.more),
            }),
          ),
        )
      : null,
  );
}

export function renderPerson(row: PersonRow, env: ViewEnv): HTMLElement {
  const el = h(
    'div',
    { class: 'person' },
    faceButton(row.author, env),
    h(
      'div',
      { class: 'pmain' },
      h(
        'div',
        { class: 'nhead' },
        nameButton(row.author, env),
        petnameProfileName(row.author)
          ? h('span', { class: 'muted clip' }, petnameProfileName(row.author))
          : null,
        row.followsYou ? h('span', { class: 'badge' }, t('profile.followsYou')) : null,
      ),
      h('div', { class: 'muted clip' }, row.about),
    ),
    row.self ? null : followButton(env, row.author.pubkey, row.followed),
  );
  el.addEventListener('click', (e) => {
    if ((e.target as Element).closest('button')) return;
    env.open('profile', { pubkey: row.author.pubkey, title: plainName(row.author) }, how(e));
  });
  return el;
}

export { renderNotification } from './notification.ts';
