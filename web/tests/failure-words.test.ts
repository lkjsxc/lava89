import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { Failure } from '../src/engine/protocol.ts';
import { hasKey, setLang, t } from '../src/shared/i18n.ts';
import { failureReason, failureText } from '../src/views/failure-words.ts';

afterEach(() => setLang('en'));

const codes = (): string[] => {
  const source = readFileSync(join(import.meta.dirname, '../src/engine/protocol.ts'), 'utf8');
  const block = source.slice(source.indexOf('export type Failure = {'));
  return [...block.slice(0, block.indexOf('readonly message')).matchAll(/'([a-z-]+)'/g)].map(
    (m) => m[1]!,
  );
};

it('words every failure code the engine can send', () => {
  expect(codes().length).toBeGreaterThan(20);
  for (const code of codes()) expect(hasKey(`error.${code}`), code).toBe(true);
});

it.each(['en', 'ja'] as const)('never shows an engine code as the reason in %s', (lang) => {
  setLang(lang);
  // The engine sends its finer code in `message`; the page words it or leaves it out.
  const raw = { code: 'internal', message: 'storage-write-failed' } as Failure;
  expect(failureReason(raw)).toBe(t('reason.storage-write-failed'));
  const unknown = { code: 'internal', message: 'some-new-code' } as Failure;
  expect(failureReason(unknown)).toBe(t('error.internal'));
  const same = { code: 'signer-refused', message: 'signer-refused' } as Failure;
  expect(failureReason(same)).toBe(t('error.signer-refused'));
});

it('names what did not happen and keeps outside words', () => {
  const relay = { code: 'rejected', message: 'blocked: spam' } as Failure;
  expect(failureText(relay, 'fail.what.post')).toBe(
    'Your post was not sent. A relay refused it. (blocked: spam)',
  );
  setLang('ja');
  expect(failureText(relay, 'fail.what.post')).toBe(
    '投稿を送れませんでした。リレーに拒否されました。（blocked: spam）',
  );
});
