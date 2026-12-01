// A public-key sign-in cannot sign. Every place that would write says why and how to change it, and no press is
// silently swallowed.
import { afterEach, expect, it } from 'vitest';
import type { NoteRow } from '../src/engine/protocol.ts';
import { setLang, t } from '../src/shared/i18n.ts';
import { saveViewState } from '../src/shared/view-state.ts';
import { mountCompose } from '../src/views/compose.ts';
import { actionRow } from '../src/views/note-actions.ts';
import { mountZapTab } from '../src/views/zap-tab.ts';
import { note } from './public-snapshots-support.ts';
import { account, PUBKEY, tick, vaultEnv } from './vault-ui-fixture.ts';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0).reverse()) dispose();
  document.body.replaceChildren();
  localStorage.clear();
  setLang('en');
});
const readOnly = () => {
  const x = vaultEnv({ signer: 'none' });
  cleanup.push(x.dispose);
  return x;
};
const row = (): NoteRow => ({ ...note(), author: { ...account().author, pubkey: 'b'.repeat(64) } });

it('says why at the composer, keeps Post pressable and leads to the accounts', async () => {
  const x = readOnly();
  cleanup.push(mountCompose(x.el, x.env));
  const why = x.el.querySelector<HTMLElement>('[data-f="read-only"]')!;
  expect(why.hidden).toBe(false);
  expect(why.querySelector('span')?.textContent).toBe(t('readonly.post'));
  const field = x.el.querySelector<HTMLTextAreaElement>('.ctext')!;
  field.value = 'Words that cannot be signed.';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  const post = x.el.querySelector<HTMLButtonElement>('.cbar > .btn.primary')!;
  expect(post.disabled).toBe(false);
  expect(post.getAttribute('aria-disabled')).toBe('true');
  post.click();
  await tick();
  expect(x.act).not.toHaveBeenCalled();
  expect(field.value).toBe('Words that cannot be signed.');
  expect(x.env.layer.querySelector('.toast')?.textContent).toContain(t('error.read-only'));
  x.el.querySelector<HTMLButtonElement>('.cbar > .icon.off')!.click(); // Attach
  expect(x.env.layer.querySelectorAll('.toast').length).toBeGreaterThan(0);
  why.querySelector<HTMLButtonElement>('button')!.click();
  expect(x.open).toHaveBeenCalledWith('account');
  // With a signer the line goes and Post is an ordinary button again.
  x.accounts.set({ active: PUBKEY, accounts: [account()] });
  await tick();
  expect(why.hidden).toBe(true);
  expect(post.hasAttribute('aria-disabled')).toBe(false);
  expect(post.disabled).toBe(false);
});

it('names the kind of writing: a reply and a channel message', () => {
  const reply = readOnly();
  cleanup.push(mountCompose(reply.el, reply.env, undefined, { id: 'c'.repeat(64), name: 'Aoi' }));
  expect(reply.el.querySelector('[data-f="read-only"] span')?.textContent).toBe(
    t('readonly.reply'),
  );
  const channel = readOnly();
  cleanup.push(mountCompose(channel.el, channel.env, 'room'));
  expect(channel.el.querySelector('[data-f="read-only"] span')?.textContent).toBe(
    t('readonly.message'),
  );
});

it('draws every signing action off in its place, and each press says why in both languages', () => {
  for (const lang of ['en', 'ja'] as const) {
    const x = readOnly();
    setLang(lang);
    const acts = actionRow(row(), x.env)!;
    x.el.append(acts);
    for (const name of ['reply', 'repost', 'heart', 'smile', 'bookmark']) {
      const button = acts.querySelector<HTMLButtonElement>(`.a-${name}`)!;
      expect(button.getAttribute('aria-disabled'), name).toBe('true');
      expect(button.title, name).toContain(t('error.read-only'));
      x.env.layer.replaceChildren();
      button.click();
      const toast = x.env.layer.querySelector('.toast')!;
      expect(toast.textContent, name).toContain(t('error.read-only'));
      expect(toast.querySelector('.lnk')?.textContent, name).toBe(t('readonly.switch'));
    }
    acts.querySelector<HTMLButtonElement>('.a-zap')!.click();
    const [kind, state] = x.open.mock.lastCall!;
    expect(kind).toBe('zap');
    const env = { ...x.env, instance: `zap-read-only-${lang}` };
    saveViewState(env.instance, state);
    const zap = document.createElement('div');
    cleanup.push(mountZapTab(zap, env));
    expect(zap.textContent).toContain(t('zap.signIn'));
    expect(zap.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(x.close).not.toHaveBeenCalled();
    expect(x.act).not.toHaveBeenCalled();
  }
  expect(t('error.read-only')).toContain('公開鍵だけでログインしている');
});

it('leaves a visitor without the count-less actions', () => {
  const x = readOnly();
  x.accounts.set({ accounts: [] });
  const acts = actionRow(row(), x.env)!;
  expect(acts.querySelector('.a-smile, .a-bookmark')).toBeNull();
  expect(acts.querySelector('.a-heart')?.getAttribute('aria-disabled')).toBe('true');
});
