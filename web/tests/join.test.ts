import { afterEach, expect, it, vi } from 'vitest';
import { mountJoin } from '../src/views/join.ts';
import { PUBKEY, success, tick, vaultEnv } from './vault-ui-fixture.ts';

afterEach(() => document.body.replaceChildren());

it('Create account: one button first; after it the key part is open, optional steps follow', async () => {
  const x = vaultEnv();
  x.act.mockResolvedValue(success({ key: 'nsec1fixture' }));
  const off = mountJoin(x.el, x.env);
  try {
    const q = (f: string) => x.el.querySelector<HTMLButtonElement>(`[data-f="${f}"]`);
    expect(q('join-make')).not.toBeNull();
    expect(x.el.querySelector('.jrest')?.hasAttribute('hidden')).toBe(true);
    q('join-make')?.click();
    await tick();
    expect(x.act).toHaveBeenCalledWith({ a: 'account.add', how: 'create' });
    expect(x.act).toHaveBeenCalledWith({ a: 'account.key', pubkey: PUBKEY });
    expect(x.el.querySelector('.jrest')?.hasAttribute('hidden')).toBe(false);
    expect(q('show')).not.toBeNull();
    expect(q('copy')).not.toBeNull();
    // The password form is closed until asked.
    expect(x.el.querySelector('.kbox')).toBeNull();
    q('join-password')?.click();
    expect(x.el.querySelector('.kbox')).not.toBeNull();
    // Not saving does not block: the profile step can be used at once.
    const name = x.el.querySelector<HTMLInputElement>('[data-f="join-name"]')!;
    name.value = 'Aoi';
    q('join-profile')?.click();
    expect(x.act).toHaveBeenCalledWith(expect.objectContaining({ a: 'profile.save', as: PUBKEY }));
  } finally {
    off();
    vi.restoreAllMocks();
    x.dispose();
  }
});
