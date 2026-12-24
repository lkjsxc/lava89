import { afterEach, expect, it, vi } from 'vitest';
import type { ActResult } from '../src/engine/client.ts';
import type { Action } from '../src/engine/protocol.ts';
import { en } from '../src/shared/strings-en.ts';
import { mountLogin } from '../src/views/login.ts';
import { setup } from './wishes-support.ts';

afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
});

it('a signer app that does not answer is not called a missing extension', async () => {
  const x = setup();
  x.engine.act = vi.fn(
    async (_action: Action): Promise<ActResult> => ({
      t: 'result',
      req: 'bunker',
      ok: false,
      error: { code: 'signer-missing' },
    }),
  );
  const dispose = mountLogin(x.el, x.env);
  const input = x.el.querySelector<HTMLInputElement>('input[name="lava89-key"]')!;
  input.value = `bunker://${'ab'.repeat(32)}?relay=ws://127.0.0.1:1`;
  input.dispatchEvent(new Event('input'));
  x.el.querySelector<HTMLButtonElement>('[data-f="key"]')!.click();
  await vi.waitFor(() =>
    expect(x.el.querySelector('[role="alert"]')?.textContent).toBe(en['account.fail.remote']),
  );
  dispose();
});
