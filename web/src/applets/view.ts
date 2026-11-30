import { installedApplet, removeApplet } from '../engine/applet-files.ts';
import { h } from '../shared/h.ts';
import { getLang, t } from '../shared/i18n.ts';
import { loadViewState } from '../shared/view-state.ts';
import { ability } from '../views/can.ts';
import { toast } from '../views/parts.ts';
import type { ViewEnv } from '../views/registry.ts';
import { APPLET_MAX_BYTES, type AppletError } from './abi.ts';
import { builtinLabels, builtinTitle, builtinUrl } from './catalog.ts';
import { confirmAppletRemoval } from './confirm.ts';
import { createAppletDraw } from './draw.ts';
import { createAppletEffects } from './effects.ts';
import { hexId, localDay } from './reads.ts';
import { createAppletSession } from './session.ts';

export function mountApplet(el: HTMLElement, env: ViewEnv): () => void {
  const state = loadViewState<{ id: string; title: string }>(env.instance);
  const id = typeof state.id === 'string' ? state.id : '';
  const url = builtinUrl(id);
  let name =
    builtinTitle(id) ?? (typeof state.title === 'string' ? state.title : t('applet.section'));
  let disposed = false;
  let generation = 0;
  let account = env.engine.me();
  let writable = ability(env.engine) === 'ok';
  let show = false;
  let loading = false;
  let cancelRemoval: (() => void) | undefined;
  let failed = false;
  let runtime: ReturnType<typeof createAppletSession> | undefined;
  let effects: ReturnType<typeof createAppletEffects> | undefined;

  const title = h('h2', null, name);
  const output = h('div', { class: 'applet-output' });
  el.classList.add('applet-view');
  el.replaceChildren(title, output);
  env.setTitle(name);
  const draw = createAppletDraw(env, output, (control, value, gesture) => {
    if (show) runtime?.post({ event: { id: control, value } }, gesture);
  });

  const clear = (): void => {
    generation++;
    cancelRemoval?.();
    cancelRemoval = undefined;
    runtime?.close();
    runtime = undefined;
    effects?.dispose();
    effects = undefined;
    draw.clear();
  };
  const fail = (reason: AppletError): void => {
    clear();
    loading = false;
    failed = true;
    const copy =
      reason === 'timeout'
        ? 'applet.timeout'
        : reason === 'memory'
          ? 'applet.memory'
          : 'applet.invalid';
    output.replaceChildren(
      h('p', { class: 'muted', role: 'status' }, t(copy)),
      h('button', { type: 'button', class: 'btn', onclick: start }, t('applet.restart')),
    );
  };
  async function bytes(): Promise<ArrayBuffer> {
    if (url) {
      const response = await fetch(url);
      if (!response.ok) throw new Error('builtin unavailable');
      const module = await response.arrayBuffer();
      if (module.byteLength > APPLET_MAX_BYTES) throw new Error('builtin size');
      return module;
    }
    if (!hexId(id)) throw new Error('invalid installed id');
    const applet = await installedApplet(id);
    if (!applet || applet.file.size > APPLET_MAX_BYTES) throw new Error('not installed');
    name = applet.name;
    return applet.file.arrayBuffer();
  }
  function start(): void {
    if (disposed || loading || !show) return;
    clear();
    loading = true;
    failed = false;
    output.replaceChildren(h('p', { class: 'muted', role: 'status' }, t('applet.loading')));
    const run = generation;
    void bytes()
      .then((module) => {
        if (disposed || run !== generation) return;
        title.textContent = name;
        env.setTitle(name);
        effects = createAppletEffects(env, id, name, (message) => runtime?.post(message));
        effects.visible(show);
        runtime = createAppletSession(
          {
            locale: getLang(),
            now_ms: Date.now(),
            today: localDay(),
            account: account || null,
            writable,
            labels: builtinLabels(id),
          },
          (reply, gesture) => {
            loading = false;
            draw.render(reply.view);
            effects?.run(reply.effects, gesture);
          },
          fail,
        );
        runtime.start(module);
      })
      .catch(() => {
        if (run === generation) fail('invalid');
      });
  }
  const visibility = (): void => {
    show = env.visible.get() && document.visibilityState !== 'hidden';
    draw.visible(show);
    effects?.visible(show);
    if (show && !runtime && !failed) start();
  };
  const off = env.visible.subscribe(visibility);
  const offAccount = env.engine.accounts.subscribe(() => {
    const next = env.engine.me();
    const can = ability(env.engine) === 'ok';
    if (next === account && can === writable) return;
    account = next;
    writable = can;
    loading = false;
    clear();
    if (show && !failed) start();
  });
  document.addEventListener('visibilitychange', visibility);
  if (!url && hexId(id)) {
    env.menu(() => [
      {
        label: t('applet.remove'),
        danger: true,
        run: () => {
          cancelRemoval = confirmAppletRemoval(env, name, () => {
            void removeApplet(id)
              .then(env.close)
              .catch(() => toast(env.layer, t('applet.removeFailed')));
          });
        },
      },
    ]);
  }
  visibility();
  return () => {
    disposed = true;
    off();
    offAccount();
    document.removeEventListener('visibilitychange', visibility);
    clear();
  };
}
