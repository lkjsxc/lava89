import { hasPrivateWorkspace } from '../engine/move-private.ts';
import { pageStorageLease } from '../engine/storage-authority.ts';
import { h } from '../shared/h.ts';
import { BACKUP, DONE, NEW, OLD, receive, snapshot, target, valid } from './state.ts';
import { moveWords } from './words.ts';

const key = 'lava89-move-v1';
const lang = navigator.language.startsWith('ja') ? 'ja' : 'en';
const words = moveWords[lang];
document.documentElement.lang = lang;
const status = h('p', { role: 'status' });
const main = h(
  'main',
  null,
  h('img', { src: '/icon.svg', alt: '', width: 48, height: 48 }),
  h('h1', null, words.title),
  status,
);
document.body.append(main);
const nonceValid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
const message = (
  data: unknown,
): data is { k: string; nonce: string; entries?: unknown; result?: string } =>
  !!data &&
  typeof data === 'object' &&
  'k' in data &&
  data.k === key &&
  'nonce' in data &&
  nonceValid(data.nonce);

function receiver(): void {
  const opener = window.opener as Window | null;
  const nonce = new URL(location.href).searchParams.get('nonce');
  if (!opener || !nonceValid(nonce)) {
    status.textContent = words.wrong;
    return;
  }
  status.textContent = words.receiving;
  const listen = (event: MessageEvent): void => {
    if (
      event.origin !== OLD ||
      event.source !== opener ||
      !message(event.data) ||
      event.data.nonce !== nonce ||
      !valid(event.data.entries)
    )
      return;
    let result: string;
    try {
      result = receive(localStorage, event.data.entries);
    } catch {
      result = 'failed';
    }
    status.textContent =
      result === 'ok' ? words.moved : result === 'conflict' ? words.conflict : words.fail;
    opener.postMessage({ k: key, nonce, result }, OLD);
    window.removeEventListener('message', listen);
  };
  window.addEventListener('message', listen);
  opener.postMessage({ k: key, nonce, result: 'ready' }, OLD);
}

function backup(): HTMLElement {
  return h('a', { href: OLD + BACKUP, target: '_blank', rel: 'noopener noreferrer' }, words.backup);
}
function finish(): void {
  // If marking fails, do not pretend subsequent visits can skip the move.
  localStorage.setItem(DONE, '1');
  if (localStorage.getItem(DONE) !== '1') throw new Error();
  location.replace(target(location));
}

async function source(): Promise<void> {
  let state: ReturnType<typeof snapshot>;
  try {
    if (localStorage.getItem(DONE) === '1') {
      location.replace(target(location));
      return;
    }
    state = snapshot(localStorage);
  } catch {
    status.textContent = words.fail;
    main.append(backup());
    return;
  }
  const privateData = state.excluded || (await hasPrivateWorkspace());
  if (!state.entries.length && !privateData) {
    finish();
    return;
  }
  status.textContent = words.intro;
  if (privateData) main.append(h('p', null, words.private), backup());
  const confirm = h('input', { type: 'checkbox' });
  const action = h('button', { type: 'button', disabled: privateData }, words.action);
  if (privateData) {
    main.append(h('label', null, confirm, words.confirm));
    confirm.addEventListener('change', () => {
      action.disabled = !confirm.checked;
    });
  }
  main.append(action);
  action.addEventListener('click', () => {
    if (privateData && !confirm.checked) return;
    if (!state.entries.length) {
      try {
        finish();
      } catch {
        status.textContent = words.fail;
      }
      return;
    }
    const nonce = crypto.randomUUID();
    const peer = window.open(
      `${NEW}/move.html?nonce=${nonce}`,
      '_blank',
      'popup,width=520,height=420',
    );
    if (!peer) {
      status.textContent = words.popup;
      return;
    }
    action.disabled = true;
    status.textContent = words.moving;
    let sent = false;
    let timer: ReturnType<typeof setTimeout>;
    const cleanup = (): void => {
      clearTimeout(timer);
      window.removeEventListener('message', listen);
      peer.close();
      action.disabled = privateData && !confirm.checked;
    };
    const listen = (event: MessageEvent): void => {
      if (
        event.origin !== NEW ||
        event.source !== peer ||
        !message(event.data) ||
        event.data.nonce !== nonce
      )
        return;
      if (event.data.result === 'ready' && !sent) {
        try {
          // Re-read immediately before sending: do not move a stale open-page snapshot.
          state = snapshot(localStorage);
          if (!valid(state.entries) || (state.excluded && !confirm.checked)) throw new Error();
          sent = true;
          peer.postMessage({ k: key, nonce, entries: state.entries }, NEW);
        } catch {
          cleanup();
          status.textContent = words.fail;
        }
        return;
      }
      if (!sent) return;
      cleanup();
      if (event.data.result === 'ok') {
        try {
          if (JSON.stringify(snapshot(localStorage).entries) !== JSON.stringify(state.entries))
            throw new Error();
          finish();
        } catch {
          status.textContent = words.fail;
        }
      } else status.textContent = event.data.result === 'conflict' ? words.conflict : words.fail;
    };
    window.addEventListener('message', listen);
    timer = setTimeout(() => {
      cleanup();
      status.textContent = words.fail;
    }, 20000);
  });
}

if (location.origin === OLD)
  void source().catch(() => {
    status.textContent = words.fail;
    main.append(backup());
  });
else if (location.origin === NEW && location.pathname === '/move.html') {
  if (await pageStorageLease()) receiver();
  else status.textContent = words.fail;
} else status.textContent = words.wrong;
