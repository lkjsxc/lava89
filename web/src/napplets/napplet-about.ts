import type { AppletEvent, NappletManifest } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { knownPerson } from '../shared/people.ts';
import { plainName, shortNpub, unnamed } from '../views/parts.ts';
import type { ViewEnv } from '../views/registry.ts';
import { reactorLine } from './napplet-home-picks.ts';
import { type NappletPick, watchNappletPicks } from './napplet-picks.ts';
import { manifestTarget, reactionKey } from './napplet-reaction-target.ts';
import { createNappletReactions } from './napplet-reactions.ts';
import { nappletRead } from './napplet-reads.ts';

export function showNappletAbout(
  env: ViewEnv,
  manifest: NappletManifest,
  title: string,
  owner: HTMLElement,
  pick: NappletPick | null | undefined,
  proof?: AppletEvent,
): () => void {
  const authorLine = h('p', { class: 'muted napplet-author', hidden: true });
  const showAuthor = (author = knownPerson(manifest.author)): void => {
    if (!author) return;
    const key = shortNpub(author);
    const name = plainName(author);
    authorLine.textContent = t('napplet.author', {
      author: unnamed(author) || name === key ? key : `${name} (${key})`,
    });
    authorLine.title = author.npub;
    authorLine.hidden = false;
  };
  showAuthor();
  const release = nappletRead(
    env.engine,
    { source: 'people', authors: [manifest.author] },
    1,
    (rows) => {
      const row = rows[0];
      if (row?.kind === 'person' && row.author.pubkey === manifest.author)
        showAuthor(knownPerson(manifest.author) ?? row.author);
    },
    owner,
  );
  const label = t('napplet.about');
  const dialog = h('dialog', { class: 'install-sheet napplet-about', 'aria-label': label });
  const overlay = h('div', { class: 'napplet-about-overlay' });
  const reactions = createNappletReactions({ ...env, layer: overlay }, dialog);
  const target = manifestTarget(manifest, proof?.id === manifest.id ? proof : undefined);
  const controls = reactions.controls(target, title, true);
  let line: HTMLElement | null = null;
  const drawReactors = (current?: NappletPick): void => {
    line?.remove();
    line = current ? reactorLine(current, env.engine.me()) : null;
    if (line) controls.after(line);
  };
  // A running tab has no discovery snapshot. Load its pick while About is open.
  const picks =
    pick === undefined
      ? watchNappletPicks(env.engine, ({ picks }) => {
          const key = reactionKey(target);
          drawReactors(picks.find((item) => item.source === 'reacted' && item.key === key));
        })
      : undefined;
  const before = document.activeElement;
  const close = (): void => {
    release();
    reactions.dispose();
    picks?.dispose();
    dialog.close();
    dialog.remove();
    if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
  };
  const terms = h('dl', null);
  const add = (label: string, value: string | HTMLElement): void => {
    terms.append(h('dt', null, label), h('dd', null, value));
  };
  add(t('napplet.hash'), h('code', null, manifest.hash));
  if (manifest.required.length) add(t('napplet.required'), manifest.required.join(', '));
  if (manifest.optional.length) add(t('napplet.optional'), manifest.optional.join(', '));
  if (manifest.source) {
    const url = URL.canParse(manifest.source) ? new URL(manifest.source) : undefined;
    const link =
      url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
        ? h('a', { href: url.href, target: '_blank', rel: 'noopener noreferrer' }, manifest.source)
        : manifest.source;
    add(t('napplet.source'), link);
  }
  dialog.append(
    h('h2', null, title),
    authorLine,
    h('p', { class: 'napplet-description' }, manifest.description),
    controls,
    terms,
    h(
      'div',
      { class: 'install-actions' },
      h('button', { type: 'button', class: 'btn', onclick: close }, t('install.close')),
    ),
  );
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.append(overlay);
  env.layer.append(dialog);
  dialog.showModal();
  if (pick) drawReactors(pick);
  picks?.visible(true);
  return close;
}
