import { legacyAppletValues } from '../engine/napplet-legacy.ts';
import type { NappletFault, NappletManifest } from '../engine/protocol.ts';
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
  type NappletTab,
  nappletName,
  nappletSaved,
  saveNapplet,
} from './napplet-catalog.ts';
import { createNappletFrame } from './napplet-frame.ts';
import { createNappletHost, NAP_DOMAINS } from './napplet-host.ts';
import { createNappletRetention } from './napplet-retention.ts';
import type { RunnerFault } from './napplet-runner.ts';

type Fault = NappletFault | RunnerFault | 'missing' | 'retired';

export function mountNapplet(el: HTMLElement, env: ViewEnv): () => void {
  const state = loadViewState<NappletTab>(env.instance);
  let manifest: NappletManifest | undefined;
  let job: AbortController | undefined;
  let frame: ReturnType<typeof createNappletFrame> | undefined;
  let dismiss: (() => void) | undefined;
  let missing: string[] = [];
  const info = h('p', { class: 'napplet-limit faint', hidden: true });
  const surface = h('div', { class: 'napplet-surface' });
  el.classList.add('napplet-view');
  el.replaceChildren(info, surface);
  const stop = (): void => {
    retention.forget();
    job?.abort();
    job = undefined;
    frame?.close();
    frame = undefined;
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
  async function load(signal: AbortSignal): Promise<void> {
    const bundle = builtinNapplet(state.id, state.ref);
    const found =
      !bundle && state.ref ? await findNapplet(env.engine, state.ref, signal) : undefined;
    const event = bundle?.event ?? found?.event;
    if (signal.aborted) return;
    if (!event) return fail(state.id && !state.ref ? 'retired' : 'missing');
    const result = await env.engine.napplets?.load(event, {
      bundled: bundle?.html,
      signal,
      account: env.engine.me() || undefined,
    });
    if (signal.aborted) return;
    if (!result) return fail('artifact-unavailable');
    if ('fault' in result) return fail(result.fault);
    const shareReference = found?.shareReference;
    manifest = shareReference ? { ...result.manifest, shareReference } : result.manifest;
    const title = builtinNappletTitle(state.id) ?? nappletName(manifest);
    const ref = shareReference ?? bundle?.reference ?? state.ref ?? manifest.reference;
    if (state.title !== title || state.ref !== ref) {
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
    frame = createNappletFrame(surface, result.html, title, fail, () =>
      createNappletHost(env, surface, result.manifest, title, migration),
    );
  }
  function open(): void {
    stop();
    job = new AbortController();
    const { signal } = job;
    surface.replaceChildren(
      h('p', { class: 'empty napplet-state', role: 'status' }, t('napplet.loading')),
    );
    void load(signal).catch(() => {
      if (!signal.aborted) fail('artifact-unavailable');
    });
  }
  const visibility = (): void => {
    if (env.visible.get() && !document.hidden) {
      retention.show();
      if (!job) open();
      else frame?.setPaused(false);
    } else if (frame) {
      frame.setPaused(true);
      dismiss?.();
      dismiss = undefined;
      retention.hide();
    } else stop();
  };
  const off = env.visible.subscribe(visibility);
  document.addEventListener('visibilitychange', visibility);
  env.menu(() => {
    if (!manifest) return [];
    const verified = manifest;
    const keep = !nappletSaved(verified);
    return [
      {
        label: t('napplet.about'),
        run: () => {
          dismiss?.();
          dismiss = showNappletAbout(env, verified, state.title ?? nappletName(verified));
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
    stop();
  };
}
