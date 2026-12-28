// lava89: the page. It draws at once from what this device saved; the engine answers from its worker when ready.
import { watchAccountProfiles } from './engine/account-profiles.ts';
import { bindSyncAccount } from './engine/app-sync.ts';
import { createEngine } from './engine/client.ts';
import { registerNappletSync } from './engine/napplet-sync.ts';
import { installShell } from './engine/offline-shell.ts';
import type { EngineConfig } from './engine/protocol.ts';
import { listenPushOpen } from './engine/push-open.ts';
import { createRecordSync } from './engine/record-sync.ts';
import { createTransport } from './engine/startup.ts';
import { pageStorageLease, watchStorageMoved } from './engine/storage-authority.ts';
import { createIdleLock } from './shared/account-idle.ts';
import { installExternalLinks } from './shared/external-links.ts';
import { rememberAccounts, rememberedAccounts, rememberFace } from './shared/face.ts';
import { resolveLang, setLang, t } from './shared/i18n.ts';
import { openIncomingLink } from './shared/incoming-link.ts';
import { pressedAt, watchPairs } from './shared/keys.ts';
import { layoutKey, spacesKey } from './shared/layout-store.ts';
import { migrateStorage } from './shared/migrate.ts';
import { learnPerson } from './shared/people.ts';
import { createSettings } from './shared/settings.ts';
import { installSounds } from './shared/sounds.ts';
import { kv, setStorageWritable } from './shared/storage.ts';
import { showBootFailed } from './ui/boot-failed.ts';
import { createTopBar } from './ui/topbar.ts';
import { backupPending } from './views/account-key.ts';
import { createAnimationOwner } from './views/animation-owner.ts';
import { createAvatarOwner } from './views/avatar-owner.ts';
import { installEmojiPeek } from './views/emoji-peek.ts';
import { mountNotices } from './views/notices.ts';
import { toast } from './views/parts.ts';
import { installQuickReactions } from './views/quick-reaction-owner.ts';
import { setServed } from './views/registry.ts';
import { installNoteClock } from './views/stamp-time.ts';
import { takeVisitorDraft } from './views/visitor-draft.ts';
import { appCommands } from './wm/commands.ts';
import { createWmController, type Wm } from './wm/controller.ts';
import { createHost } from './wm/host.ts';
import { layoutScope } from './wm/layout-scope.ts';
import { otherTabs } from './wm/other-tabs.ts';
import { FAMILY, familyOf, GUEST } from './wm/presets.ts';
import { retireSaved } from './wm/reset.ts';
import { parseActive, SPACES } from './wm/spaces.ts';
import { createSpacesBar } from './wm/spaces-bar.ts';
import { createWmStore } from './wm/store.ts';
import { registerWmSync } from './wm/sync.ts';

let routeHints: ((event: KeyboardEvent) => boolean) | undefined;
watchPairs(window, (event) => routeHints?.(event) ?? false);
installExternalLinks(window);
let storageMoved = false;
let showStorageMoved = () => {
  storageMoved = true;
};
watchStorageMoved(() => {
  setStorageWritable(false);
  showStorageMoved();
});
setStorageWritable(await pageStorageLease());
migrateStorage();
const cached = kv.get('account');
let settingsAccount = typeof cached === 'string' ? cached : '';
const settings = createSettings(settingsAccount);
const stopSounds = installSounds(settings);
const stopNoteClock = installNoteClock(settings);
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) {
    stopSounds();
    stopNoteClock();
  }
});
let language = resolveLang(settings.get().language);
setLang(language);
document.documentElement.lang = language;

const engine = createEngine(
  await createTransport(__ENGINE_URL__).catch((cause) => {
    showBootFailed();
    throw cause;
  }),
);
const configure = (): void =>
  engine.configure({
    language,
    clientTag: settings.get().clientTag,
    clientTagAccount: settingsAccount || undefined,
    signedOutGlobalFilter: settings.get().visitorFilter,
    linkPreviews: settings.get().linkPreviews,
    heuristics: true,
    prefetch: true,
    mock: kv.get('mock') as EngineConfig['mock'],
  });
configure();
engine.info.subscribe((i) => setServed(i?.version ?? 0));
// The last account is remembered (its key, and its face and kind of signer) so the first frame already shows who
// is reading and asks for the first lists as that person, before the engine has spoken.
if (typeof cached === 'string')
  engine.accounts.set({
    accounts: rememberedAccounts(cached).map((a) => ({ ...a, author: learnPerson(a.author) })),
    active: cached,
  });
watchAccountProfiles(engine);
const stopIdleLock = createIdleLock(engine, settings);
window.addEventListener('pagehide', (event) => void (event.persisted || stopIdleLock()));
engine.accounts.subscribe((a) => {
  if (a.active) kv.set('account', a.active);
  else kv.remove('account');
  rememberAccounts(a.accounts);
  rememberFace(a.accounts.find((x) => x.author.pubkey === a.active));
  const activeAccount = a.active ?? '';
  if (settingsAccount !== activeAccount) {
    settingsAccount = activeAccount;
    settings.setAccount(activeAccount);
  }
});

const host = createHost();
routeHints = host.hints.key;
showStorageMoved = () => {
  toast(host.layer, t('shell.updateReady'), () => location.reload(), t('shell.reload'));
};
if (storageMoved) showStorageMoved();
const faces = createAvatarOwner(host.app, engine.avatars);
// The cancel window's notices, and the toast that says which account is in use whenever that changes.
const notices = mountNotices(host, engine, () => ctl?.go('follow-care'));
const animations = createAnimationOwner(host.app, settings);
const stopQuickReactions = installQuickReactions(host.app, settings);
const disposeHost = host.dispose;
host.dispose = () => {
  for (const stop of notices) stop();
  animations();
  stopQuickReactions();
  faces.dispose();
  disposeHost();
};
host.look(settings.get());
const scope = layoutScope();
const store = createWmStore(scope);
let ctl: Wm | undefined;
let shown = 0; // the workspace `ctl` shows
let family = ''; // the layout family `ctl` shows: the reader's own, or the visitor's while signed out
// This browser tab's own workspace; what is stored is only where it starts.
let picked = parseActive(store.get(spacesKey(FAMILY)));
// This workspace goes back with Undo. Every layout: each workspace of both families first sends the tabs its default
// lacks to its own closed tabs, with what they held (this one through its controller); then the layouts are forgotten,
// but for any workspace whose closed tabs the device had no room to keep.
const resetLayouts = (every: boolean): void => {
  const here = ctl?.reset(!every) ?? true;
  if (!every) return;
  const kept = new Set(here ? [] : [layoutKey(family, shown)]);
  for (const f of [FAMILY, GUEST])
    for (let n = 1; n <= SPACES; n++)
      if ((f !== family || n !== shown) && !retireSaved(store.get(layoutKey(f, n)), f, n))
        kept.add(layoutKey(f, n));
  store.reset(kept);
  if (kept.size) toast(host.layer, t('set.resetLayoutsPartial'));
};
const go = (kind: string, focus?: string): void => ctl?.go(kind, focus);
const env = { engine, settings, layer: host.layer, resetLayouts, go };
installEmojiPeek(host.layer, {
  engine,
  layer: host.layer,
  open: (kind, state) => ctl?.open(kind, state),
});
function update(): void {
  const n = picked;
  const f = familyOf(Boolean(engine.me()));
  if (ctl && (shown !== n || family !== f)) ctl.dispose(), (ctl = undefined);
  if (!ctl)
    ctl = createWmController(env, host, store.space((family = f), (shown = n)), f, {
      commands: () => appCommands({ engine, settings, layer: host.layer, workspace: shown, pick }),
      tabs: () => otherTabs(store, family, shown),
      show: (tab, workspace) => {
        if (workspace) {
          pick(workspace);
          ctl?.show(tab);
        }
      },
    });
  bar.show(n);
}
const pick = (n: number): void => {
  if (n === picked) return;
  picked = n;
  store.save(spacesKey(FAMILY), { active: n });
  update();
};
const bar = createSpacesBar(pick);
const top = createTopBar(host.bar, {
  engine,
  settings,
  spaces: bar.el,
  closeTab: host.closeTab.el,
  search: (at) => ctl?.search(at),
  grabNewTab: (e, activate, onDrag) => ctl?.grabNewTab(e, activate, onDrag),
  layer: host.layer,
  open: (kind, state) =>
    (kind === 'account' || kind === 'login' || kind === 'messages') && !state
      ? ctl?.go(kind)
      : kind === 'compose' && !state
        ? ctl?.compose()
        : ctl?.open(kind, state),
});
update();
const sync = engine.sync && createRecordSync(engine.sync);
if (sync) {
  registerWmSync(sync, store, scope);
  registerNappletSync(sync, () => engine.me());
  bindSyncAccount(engine, settings, sync);
}

// Signing in brings the reader's own layout, signing out the visitor's. A key that still has to be saved keeps
// its tab through the change.
engine.accounts.subscribe(() => {
  if (familyOf(Boolean(engine.me())) === family) return;
  // The visitor's layout is left as it was read in: the tab that signed in has done its work, and what the visitor
  // wrote in Post goes on in the reader's.
  const carried = engine.me() ? takeVisitorDraft() : undefined;
  if (engine.me()) ctl?.drop('login');
  update();
  if (carried) ctl?.open('compose', carried);
  if (backupPending()) ctl?.go('account');
});

let taggedAccount = settingsAccount;
let tagged = settings.get().clientTag;
let previews = settings.get().linkPreviews;
let folds = settings.get().visitorFilter;
settings.subscribe((s) => {
  host.look(s);
  const next = resolveLang(s.language);
  const reconfigure =
    previews !== s.linkPreviews ||
    s.clientTag !== tagged ||
    settingsAccount !== taggedAccount ||
    folds !== s.visitorFilter;
  previews = s.linkPreviews;
  tagged = s.clientTag;
  taggedAccount = settingsAccount;
  folds = s.visitorFilter;
  if (next === language) {
    if (reconfigure) configure();
    return;
  }
  // Another language: every label is drawn again.
  language = next;
  setLang(next);
  document.documentElement.lang = next;
  configure();
  ctl?.dispose();
  ctl = undefined;
  update();
  top.render();
});

window.addEventListener(
  'keydown',
  (e) => {
    const at = pressedAt(e, 'workspace');
    if (at >= 0) e.preventDefault(), pick(at + 1);
  },
  true,
);

const launch = async (kind: string, state?: object): Promise<void> => {
  await sync?.afterRead();
  ctl?.launch(kind, state);
  if (kind === 'compose' && !state)
    host.root
      .querySelector<HTMLElement>('.pane.cur .view[data-kind="compose"] textarea')
      ?.focus({ preventScroll: true });
};
const incoming = (path?: string): void => {
  void openIncomingLink(
    engine,
    (kind, ref) => launch(kind, { ref }),
    (text) => toast(host.layer, text),
    launch,
    path,
  );
};
incoming();
if (
  location.origin === 'https://lkjstr.lkjsxc.com' &&
  new URLSearchParams(location.search).get('lava89-backup') === '1'
)
  ctl?.go('account');
if (__REAL_ENGINE__) {
  listenPushOpen(incoming);
  installShell(
    () =>
      engine.posting?.get() ||
      Array.from(document.querySelectorAll<HTMLTextAreaElement>('textarea.ctext')).some(
        (field) => field.value.length > 0,
      ) ||
      document.querySelector('.compose .thumb, .compose .cctx') !== null,
    (reload) => toast(host.layer, t('shell.updateReady'), reload, t('shell.reload')),
    engine.info,
  );
}
