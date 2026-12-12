import { legacyAppletValues } from '../engine/napplet-legacy.ts';
import { accountScopedStorage } from '../engine/napplet-sync.ts';
import type { AppletEvent, NappletFault, NappletManifest } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { openEventItem } from '../views/event-open.ts';
import { copy } from '../views/parts.ts';
import type { ViewEnv } from '../views/registry.ts';
import {
  builtinNapplet,
  builtinNappletTitle,
  findNapplet,
  nappletName,
} from './napplet-catalog.ts';
import { createNappletFrame } from './napplet-frame.ts';
import { createNappletHost, NAP_DOMAINS } from './napplet-host.ts';
import { nappletSaveItem } from './napplet-post.ts';
import { createNappletRetention } from './napplet-retention.ts';
import type { RunnerFault } from './napplet-runner.ts';
import {
  applyNappletTabTarget,
  type NappletTab,
  nappletAddress,
  retiredTimer,
  savedNappletTabTarget,
  settleNappletTab,
  watchNappletTabTarget,
} from './napplet-tab-target.ts';

type Fault = NappletFault | RunnerFault | 'missing' | 'retired';
const retryDelay = [250, 750] as const;
const openBudgetMs = 12_500;
const transient = (fault: Fault): boolean =>
  fault === 'missing' ||
  fault === 'busy' ||
  fault === 'artifact-unavailable' ||
  fault === 'frame-timeout';

export function mountNapplet(el: HTMLElement, env: ViewEnv): () => void {
  settleNappletTab(env.instance);
  let state = loadViewState<NappletTab>(env.instance);
  let manifest: NappletManifest | undefined;
  let pinned: AppletEvent | undefined;
  let job: AbortController | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let slowTimer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let stage: Fault = 'missing';
  let frameReady = false;
  let frame: ReturnType<typeof createNappletFrame> | undefined;
  let host = '';
  let slow = false;
  const info = h('p', { class: 'napplet-limit faint', hidden: true });
  const surface = h('div', { class: 'napplet-surface' });
  el.classList.add('napplet-view');
  el.replaceChildren(info, surface);
  const status = h('p', { class: 'empty napplet-state', role: 'status' });
  const stop = (): void => {
    retention.forget();
    clearTimeout(deadline);
    clearTimeout(retryTimer);
    clearTimeout(slowTimer);
    deadline = retryTimer = slowTimer = undefined;
    job?.abort();
    job = undefined;
    frame?.close();
    frame = undefined;
    frameReady = false;
  };
  const retention = createNappletRetention(stop);
  const fail = (fault: Fault): void => {
    stop();
    surface.replaceChildren(
      h(
        'div',
        { class: 'empty napplet-state', role: 'status' },
        h('p', null, t(`napplet.${fault}`)),
        fault === 'retired'
          ? null
          : h('button', { type: 'button', class: 'btn', onclick: open }, t('compose.retry')),
      ),
    );
  };
  const visible = (): boolean => env.visible.get() && !document.hidden;
  const loading = (): void => {
    status.textContent = slow
      ? host
        ? t('napplet.slowHost', { host })
        : t('napplet.slow')
      : t('napplet.loading');
    if (!surface.contains(status)) surface.prepend(status);
  };
  function retryOrFail(signal: AbortSignal, fault: Fault): void {
    if (signal.aborted) return;
    if (!visible() && !frameReady) return stop();
    const delay = retryDelay[attempt - 1];
    if (frameReady || !transient(fault) || delay === undefined) return fail(fault);
    frame?.close();
    frame = undefined;
    stage = fault;
    loading();
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      if (signal.aborted || !visible()) return;
      runAttempt(signal);
    }, delay);
  }
  function runAttempt(signal: AbortSignal): void {
    attempt++;
    stage = 'missing';
    void load(signal).catch(() => retryOrFail(signal, 'artifact-unavailable'));
  }
  async function load(signal: AbortSignal): Promise<void> {
    const bundle = builtinNapplet(state.id, state.ref, state.address, state.eventId);
    const found =
      !bundle && !pinned && state.ref
        ? await findNapplet(env.engine, state.ref, signal, el)
        : undefined;
    const event = bundle?.event ?? pinned ?? found?.event;
    if (signal.aborted) return;
    // A Timer link with relay hints is recognised only once its manifest resolves; Clock now serves it.
    if (found?.manifest && retiredTimer(nappletAddress(found.manifest)))
      return applyNappletTabTarget(env.instance, { id: 'clock' });
    if (!event) {
      if (state.id && !state.ref) return fail('retired');
      if (found === null || !state.ref) return fail('missing'); // Invalid address, not a missing relay result.
      return retryOrFail(signal, 'missing');
    }
    stage = 'artifact-unavailable';
    const result = await env.engine.napplets?.load(event, {
      bundled: bundle?.html,
      signal,
      account: env.engine.me() || undefined,
      progress: (name) => {
        host = name;
        if (slow) loading();
      },
    });
    if (signal.aborted) return;
    if (!result) return retryOrFail(signal, 'artifact-unavailable');
    if ('fault' in result) return retryOrFail(signal, result.fault);
    const shareReference = found?.shareReference ?? manifest?.shareReference;
    manifest = shareReference ? { ...result.manifest, shareReference } : result.manifest;
    state.eventId = manifest.id;
    state.address = nappletAddress(manifest);
    const title = builtinNappletTitle(state.id) ?? nappletName(manifest);
    const ref = /^nevent1/i.test(state.ref ?? '')
      ? state.ref
      : (shareReference ?? bundle?.reference ?? state.ref ?? manifest.reference);
    // The runtime may learn a better share reference. Keep the layout's target stable.
    state.layoutTarget ??= savedNappletTabTarget(state);
    state.title = title;
    state.ref = ref;
    saveViewState(env.instance, state);
    env.setTitle(title);
    const missing = manifest.required.filter(
      (domain) => !(NAP_DOMAINS as readonly string[]).includes(domain),
    );
    info.textContent = missing.length ? t('napplet.limits', { domains: missing.join(', ') }) : '';
    info.hidden = !missing.length;
    const legacy =
      bundle?.html && builtinNappletTitle(manifest.identifier) ? manifest.identifier : undefined;
    const migration = legacy
      ? {
          previousValues: () => legacyAppletValues(legacy),
        }
      : undefined;
    stage = 'frame-timeout';
    frame = createNappletFrame(
      surface,
      result.html,
      title,
      (fault) => retryOrFail(signal, fault),
      () => createNappletHost(env, surface, result.manifest, title, migration),
      () => {
        if (signal.aborted) return;
        pinned = event;
        frameReady = true;
        status.remove();
        clearTimeout(deadline);
        clearTimeout(slowTimer);
        deadline = slowTimer = undefined;
      },
    );
  }
  function open(): void {
    stop();
    if (!visible()) return;
    job = new AbortController();
    const { signal } = job;
    attempt = 0;
    host = '';
    slow = false;
    surface.replaceChildren(status);
    loading();
    slowTimer = setTimeout(() => {
      slow = true;
      loading();
    }, 3000);
    deadline = setTimeout(() => {
      if (!signal.aborted) fail(stage);
    }, openBudgetMs);
    runAttempt(signal);
  }
  const visibility = (): void => {
    if (visible()) {
      retention.show();
      if (!job) open();
      else frame?.setPaused(false);
    } else if (frame && frameReady) {
      frame.setPaused(true);
      retention.hide();
    } else stop();
  };
  const off = env.visible.subscribe(visibility);
  // Shared storage of the signed lava89 catalog belongs to the active account. Start a new
  // session for the next account rather than let the running napplet carry state across.
  let account = env.engine.me();
  const offAccount = env.engine.accounts.subscribe(() => {
    const next = env.engine.me();
    if (next === account) return;
    account = next;
    if (!job || !manifest || !accountScopedStorage(manifest)) return;
    if (visible()) open();
    else stop();
  });
  const offTarget = watchNappletTabTarget(env.instance, () => {
    const next = loadViewState<NappletTab>(env.instance);
    const before = savedNappletTabTarget(state) ?? state;
    const after = savedNappletTabTarget(next) ?? next;
    state = next;
    if (before.id === after.id && before.ref === after.ref) return;
    manifest = undefined;
    pinned = undefined;
    state.eventId = undefined;
    state.address = undefined;
    info.hidden = true;
    open();
  });
  document.addEventListener('visibilitychange', visibility);
  env.menu(() => {
    if (!manifest) return [];
    const verified = manifest;
    return [
      openEventItem(env, verified.id, 'actx.what.post', nappletName(verified)),
      nappletSaveItem(verified, env),
      {
        label: t('menu.copyLink'),
        run: () => {
          const ref = verified.shareReference ?? verified.reference;
          void copy(env, new URL(`/open/${ref}`, location.origin).href);
        },
      },
    ];
  });
  visibility();
  return () => {
    document.removeEventListener('visibilitychange', visibility);
    off();
    offAccount();
    offTarget();
    stop();
  };
}
