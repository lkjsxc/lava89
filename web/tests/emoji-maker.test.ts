// Create's two writes: a set that published while adding it to the reader's emoji failed is shown apart, and only
// the membership is retried (no second publication).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setLang } from '../src/shared/i18n.ts';
import { mountEmojiTab } from '../src/views/emoji-tab.ts';
import { success, vaultEnv } from './vault-ui-fixture.ts';

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  setLang('en');
});
it('shows a published set whose membership failed apart, and retries only the membership', async () => {
  const x = vaultEnv();
  const dispose = mountEmojiTab(x.el, x.env);
  x.el.querySelector<HTMLElement>('[data-section="create"]')!.click();
  const field = (f: string) => x.el.querySelector<HTMLInputElement>(`[data-f="${f}"]`)!;
  field('title').value = 'Mine';
  field('title').dispatchEvent(new Event('input'));
  field('address').click();
  field('code').value = 'mine-a';
  field('code').dispatchEvent(new Event('input'));
  field('url').value = 'https://example.com/a.png';
  field('url').dispatchEvent(new Event('input'));
  const ok = success({ delivery: [{ relay: 'wss://a', state: 'ok' }] as never });
  vi.mocked(x.env.engine.act)
    .mockResolvedValueOnce(ok)
    .mockResolvedValueOnce(success({ ok: false, error: { code: 'relay-unreachable' } }))
    .mockResolvedValueOnce(ok);
  field('publish').click();
  await vi.advanceTimersByTimeAsync(0);
  const calls = vi.mocked(x.env.engine.act).mock.calls.map(([a]) => a.a);
  expect(calls).toEqual(['emoji.set', 'emoji.edit']);
  expect(x.el.querySelector('[data-step="ecat.make.stepSet"]')?.textContent).toMatch(
    /Accepted by 1 relay/,
  );
  expect(x.el.querySelector('[data-step="ecat.make.stepKeep"].error')).not.toBeNull();
  expect(field('publish').textContent).toBe('Retry adding to my emoji');
  field('publish').click();
  await vi.advanceTimersByTimeAsync(0);
  const last = vi.mocked(x.env.engine.act).mock.calls.at(-1)![0];
  expect(last).toMatchObject({ a: 'emoji.edit', on: true, change: { type: 'set' } });
  expect(vi.mocked(x.env.engine.act).mock.calls.filter(([a]) => a.a === 'emoji.set')).toHaveLength(
    1,
  );
  expect(x.el.querySelector('[data-step="ecat.make.stepKeep"]')?.textContent).toMatch(/Accepted/);
  dispose();
  x.dispose();
});
