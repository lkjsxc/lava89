import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { Failure } from '../src/engine/protocol.ts';
import { hasKey, setLang, t } from '../src/shared/i18n.ts';
import { failureReason, failureText, uploadFailure } from '../src/views/failure-words.ts';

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

it.each(['en', 'ja'] as const)(
  'words an upload failure as the media server, not a relay, in %s',
  (lang) => {
    setLang(lang);
    // A 401/403 from a media server arrives as `rejected` with the server address in `message`.
    const refused = { code: 'rejected', message: 'https://media.example' } as Failure;
    expect(uploadFailure(refused)).toBe(t('upload.refused'));
    expect(uploadFailure(refused)).not.toContain(t('error.rejected'));
    expect(uploadFailure({ code: 'too-large' } as Failure)).toBe(t('upload.tooLarge'));
    expect(uploadFailure({ code: 'not-found' } as Failure, 'servers.none')).toBe(t('servers.none'));
    expect(uploadFailure({ code: 'upload-payment', message: 'https://m.example' } as Failure)).toBe(
      t('error.upload-payment'),
    );
  },
);

it.each(['en', 'ja'] as const)(
  'words an unconfirmed list edit apart from a list never loaded in %s',
  (lang) => {
    setLang(lang);
    // engine_list_fresh_test.rs: a cached follow or mute list the relays did not confirm in time.
    const stale = { code: 'not-found', message: 'list-not-fresh' } as Failure;
    expect(failureReason(stale)).toBe(t('reason.list-not-fresh'));
    expect(t('reason.list-not-fresh')).not.toBe(t('reason.list-not-loaded'));
  },
);
