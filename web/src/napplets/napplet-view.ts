import { legacyAppletValues } from '../engine/napplet-legacy.ts';
import type { NappletFault, NappletManifest, NappletReactionTarget } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { t } from '../shared/i18n.ts';
import { loadViewState, saveViewState } from '../shared/view-state.ts';
import { copy, toast } from '../views/parts.ts';
import type { ViewEnv } from '../views/registry.ts';
import { showNappletAbout } from './napplet-about.ts';
import {
  builtinNapplet,
  builtinNappletTitle,
  findNapplet,
  nappletName,
  nappletSaved,
  saveNapplet,
} from './napplet-catalog.ts';
import { createNappletReactions } from './napplet-reactions.ts';
import { manifestTarget } from './napplet-reaction-target.ts';
import { createNappletFrame } from './napplet-frame.ts';
import { createNappletHost, NAP_DOMAINS } from './napplet-host.ts';
import { createNappletRetention } from './napplet-retention.ts';
import type { RunnerFault } from './napplet-runner.ts';
import {
  type NappletTab,
  savedNappletTabTarget,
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
  let state = loadViewState<NappletTab>(env.instance);
  let manifest: NappletManifest | undefined;
  let reactionTarget: NappletReactionTarget | undefined;
  const reactions = createNappletReactions(env, el);
  let job: AbortController | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let stage: Fault = 'missing';
  let frameReady = false;
  let frame: ReturnType<typeof createNappletFrame> | undefined;
  let dismiss: (() => void) | undefined;
  let missing: string[] = [];
  const info = h('p', { class: 'napplet-limit faint', hidden: true });
  const surface = h('div', { class: 'napplet-surface' });
  el.classList.add('napplet-view');
  el.replaceChildren(info, surface);
  const stop = (): void => {
    retention.forget();
    clearTimeout(deadline);
    clearTimeout(retryTimer);
    deadline = retryTimer = undefined;
    job?.abort();
    job = undefined;
    frame?.close();
    frame = undefined;
    frameReady = false;
    dismiss?.();
    dismiss = undefined;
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
    surface.replaceChildren(
      h('p', { class: 'empty napplet-state', role: 'status' }, t('napplet.loading')),
    );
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
    const bundle = builtinNapplet(state.id, state.ref);
    const found =
      !bundle && state.ref ? await findNapplet(env.engine, state.ref, signal, el) : undefined;
    const event = bundle?.event ?? found?.event;
    if (signal.aborted) return;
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
    });
    if (signal.aborted) return;
    if (!result) return retryOrFail(signal, 'artifact-unavailable');
    if ('fault' in result) return retryOrFail(signal, result.fault);
    const shareReference = found?.shareReference;
    manifest = shareReference ? { ...result.manifest, shareReference } : result.manifest;
    reactionTarget = manifestTarget(manifest, event);
    reactions.target(reactionTarget);
    const title = builtinNappletTitle(state.id) ?? nappletName(manifest);
    const ref = shareReference ?? bundle?.reference ?? state.ref ?? manifest.reference;
    if (state.title !== title || state.ref !== ref) {
      // The runtime may learn a better share reference. Keep the layout's target stable.
      state.layoutTarget ??= savedNappletTabTarget(state);
      state.title = title;
      state.ref = ref;
      saveViewState(env.instance, state);
    }
    env.setTitle(title);
    missing = manifest.required.filter(
      (domain) => !(NAP_DOMAINS as readonly string[]).includes(domain),
    );
    info.textContent = missing.length ? t('napplet.limits', { domains: missing.join(', ') }) : '';
    info.hidden = !missing.length;
    surface.replaceChildren();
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
        frameReady = true;
        clearTimeout(deadline);
        deadline = undefined;
      },
    );
  }
  function open(): void {
    stop();
    if (!visible()) return;
    job = new AbortController();
    const { signal } = job;
    attempt = 0;
    loading();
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
      dismiss?.();
      dismiss = undefined;
      retention.hide();
    } else stop();
  };
  const off = env.visible.subscribe(visibility);
  const offTarget = watchNappletTabTarget(env.instance, () => {
    const next = loadViewState<NappletTab>(env.instance);
    const before = savedNappletTabTarget(state) ?? state;
    const after = savedNappletTabTarget(next) ?? next;
    state = next;
    if (before.id === after.id && before.ref === after.ref) return;
    manifest = undefined;
    reactionTarget = undefined;
    reactions.target();
    info.hidden = true;
    open();
  });
  document.addEventListener('visibilitychange', visibility);
  env.menu(() => {
    if (!manifest) return [];
    const verified = manifest;
    const keep = !nappletSaved(verified);
    const target = reactionTarget;
    return [
      ...(target
        ? [
            {
              label: t(reactions.pressed(target) ? 'napplet.removeLike' : 'key.like'),
              run: () => reactions.toggle(target),
            },
            {
              label: t('napplet.reactMenu'),
              run: () =>
                reactions.picker(
                  target,
                  el.closest('[data-pane]')?.querySelector<HTMLElement>('.tab.active') ?? el,
                ),
            },
          ]
        : []),
      {
        label: t('napplet.about'),
        run: () => {
          dismiss?.();
          dismiss = showNappletAbout(
            env,
            verified,
            state.title ?? nappletName(verified),
            el,
            undefined,
            target?.proof,
          );
        },
      },
      {
        label: t(keep ? 'napplet.save' : 'napplet.remove'),
        run: () => {
          if (!saveNapplet(verified, keep)) toast(env.layer, t('napplet.saveFailed'));
        },
      },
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
    offTarget();
    reactions.dispose();
    stop();
  };
}
