// An emoji's image uses the composer's upload operation and account-owned cancellation.
import type { EmojiChange } from '../engine/protocol.ts';
import { hostOf } from '../shared/address.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { withoutLocation } from '../shared/image-location.ts';
import { ability, able, drawOff } from './can.ts';
import { uploadFailure } from './failure-words.ts';
import { watchList } from './lists.ts';
import type { ViewEnv } from './registry.ts';

export function createEmojiForm(env: ViewEnv, add: (change: EmojiChange) => Promise<boolean>) {
  const code = h('input', {
    type: 'text',
    'aria-label': t('emoji.code'),
    placeholder: t('emoji.code'),
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    maxlength: 64,
    required: true,
  });
  const url = h('input', {
    type: 'url',
    'aria-label': t('emoji.image'),
    placeholder: 'https://',
    autocomplete: 'off',
    spellcheck: 'false',
    maxlength: 2048,
    required: true,
  });
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const status = h('div', { class: 'muted', role: 'status' });
  let busy = false;
  let disposed = false;
  let account = env.engine.me();
  let abort: AbortController | undefined;
  let server = '';
  let offServers: (() => void) | undefined;
  let retryFile: File | undefined; // At most one image, <=20 MiB; released on edit, success and disposal.
  const upload = h(
    'button',
    {
      class: 'btn',
      type: 'button',
      onclick: () => {
        if (able(env) && !busy) file.click();
      },
    },
    t('emoji.upload'),
  );
  const submit = h('button', { class: 'btn', type: 'submit' }, t('emoji.add'));
  submit.addEventListener('click', (event) => {
    if (ability(env.engine) !== 'ok') {
      event.preventDefault();
      able(env);
    }
  });
  const retry = h(
    'button',
    {
      class: 'lnk',
      type: 'button',
      hidden: true,
      onclick: () => {
        if (retryFile) void send(retryFile);
      },
    },
    t('compose.retry'),
  );
  const draw = (): void => {
    for (const control of [upload, submit]) {
      drawOff(control, ability(env.engine));
      control.disabled = busy;
    }
    code.readOnly = url.readOnly = ability(env.engine) !== 'ok';
  };
  const fail = (text: string): void => {
    status.textContent = text;
    status.classList.add('error');
    retry.hidden = !retryFile;
  };
  const send = async (image: File): Promise<void> => {
    if (!able(env) || busy || disposed) return;
    retryFile = undefined;
    retry.hidden = true;
    if (!image.type.startsWith('image/')) return fail(t('pedit.notImage'));
    if (image.size > 20 * 1024 * 1024) return fail(t('upload.over'));
    const who = env.engine.me();
    const run = (abort = new AbortController());
    busy = true;
    draw();
    status.classList.remove('error');
    status.textContent = t('upload.discovering', {
      server: server ? hostOf(server) : t('upload.server'),
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const bytes = await Promise.race([
        image.arrayBuffer(),
        new Promise<ArrayBuffer>((_, reject) => {
          timer = setTimeout(() => reject(new Error('read')), 10_000);
        }),
      ]);
      clearTimeout(timer);
      if (run.signal.aborted || disposed || env.engine.me() !== who) return;
      const result = await env.engine.act(
        {
          a: 'upload',
          as: who,
          name: image.name,
          mime: image.type,
          bytes: withoutLocation(bytes).bytes,
        },
        {
          uploadSignal: run.signal,
          progress(_sent, _total, detail) {
            if (run.signal.aborted || disposed || env.engine.me() !== who) return;
            server = detail?.server ?? server;
            status.textContent = t(`upload.${detail?.phase ?? 'uploading'}` as Key, {
              server: server ? hostOf(server) : t('upload.server'),
            });
          },
        },
      );
      if (run.signal.aborted || disposed || env.engine.me() !== who) return;
      if (result.ok && result.uploaded?.type === 'image') {
        url.value = result.uploaded.url;
        status.textContent = '';
      } else {
        retryFile = image;
        fail(uploadFailure(result.error, 'servers.none'));
      }
    } catch {
      if (!run.signal.aborted && !disposed) {
        retryFile = image;
        fail(t('upload.readFailed'));
      }
    } finally {
      clearTimeout(timer);
      if (abort === run) {
        abort = undefined;
        busy = false;
      }
      if (!disposed) draw();
    }
  };
  file.addEventListener('change', () => {
    offServers ??= watchList(env, 'media-servers', (rows) => {
      const first = rows.find((row) => row.kind === 'server');
      if (first?.kind === 'server') server = first.url;
    });
    const image = file.files?.[0];
    file.value = '';
    if (image) void send(image);
  });
  url.addEventListener('input', () => {
    abort?.abort();
    abort = undefined;
    busy = false;
    retryFile = undefined;
    retry.hidden = true;
    status.textContent = '';
    draw();
  });
  const form = h(
    'form',
    {
      class: 'semoji-form',
      onsubmit: async (event) => {
        event.preventDefault();
        if (!able(env) || busy) return;
        const who = env.engine.me();
        const before = [code.value, url.value];
        if (await add({ type: 'emoji', code: code.value.trim(), url: url.value.trim() })) {
          if (who === env.engine.me() && code.value === before[0] && url.value === before[1]) {
            code.value = url.value = '';
            code.focus();
          }
        }
      },
    },
    h('label', null, h('span', { class: 'muted' }, t('emoji.code')), code),
    h('label', null, h('span', { class: 'muted' }, t('emoji.image')), url),
    h('div', { class: 'actions' }, upload, submit, file),
    status,
    retry,
  );
  const cancel = (): void => {
    abort?.abort();
    abort = undefined;
    busy = false;
    retryFile = undefined;
    retry.hidden = true;
    status.textContent = '';
  };
  const offAccount = env.engine.accounts.subscribe(() => {
    if (account !== env.engine.me()) {
      account = env.engine.me();
      cancel();
      code.value = url.value = '';
    }
    draw();
  });
  const offVisible = env.visible.subscribe((on) => {
    if (!on) {
      cancel();
      draw();
    }
  });
  draw();
  return {
    el: form,
    dispose: () => {
      disposed = true;
      cancel();
      offAccount();
      offVisible();
      offServers?.();
    },
  };
}
