// The Check tab: explicit targets from text, plain distinct words per failure, and the operation's lifetime
// (closed on hide, unmount and account change; an account change drops the answer; secrets are never sent or kept).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CheckQuery, CheckState } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { loadViewState } from '../src/shared/view-state.ts';
import { mountCheck } from '../src/views/check.ts';
import { checkDomain, checkQuery, readCheck } from '../src/views/check-input.ts';
import { type CheckSubject, checkErrorText, checkVerdict } from '../src/views/check-words.ts';
import { account, fill, PUBKEY, vaultEnv } from './vault-ui-fixture.ts';

const HEX = 'b'.repeat(64);
const done = (outcome: CheckState['outcome'], sequence = 1): CheckState => ({
  sequence,
  terminal: outcome.k !== 'pending',
  observedAtMs: 1_765_000_000_000,
  outcome,
});

function setup() {
  const x = vaultEnv();
  const receivers: ((s: CheckState) => void)[] = [];
  const queries: CheckQuery[] = [];
  const closed = vi.fn();
  const start = vi.fn((query: CheckQuery, receive: (s: CheckState) => void) => {
    queries.push(query);
    receivers.push(receive);
    return { id: `c${queries.length}`, close: closed };
  });
  Object.assign(x.env.engine, { check: { start } });
  const unmount = mountCheck(x.el, x.env);
  const field = x.el.querySelector<HTMLInputElement>('.check-field')!;
  const go = x.el.querySelector<HTMLButtonElement>('.check-go')!;
  return {
    ...x,
    start,
    closed,
    queries,
    unmount,
    field,
    go,
    push: (s: CheckState) => receivers.at(-1)?.(s),
  };
}
beforeEach(() => localStorage.clear());
afterEach(() => {
  document.body.replaceChildren();
  setLang('en');
});

it('reads a pasted code as its kind and asks only where the text cannot say', () => {
  expect(readCheck('nostr:npub1xyz', 'name').kind).toBe('person');
  expect(readCheck('nevent1xyz', 'person').kind).toBe('post');
  expect(readCheck('alice@example.com', 'post').kind).toBe('name');
  expect(readCheck('alice@example.com', 'lightning').kind).toBeUndefined();
  expect(readCheck(HEX, 'name').hex).toBe(true);
  expect(readCheck('nsec1secret', 'person').secret).toBe(true);
  expect(checkQuery(HEX, 'name', true)).toBeUndefined();
  expect(checkQuery('nsec1secret', 'person', false)).toBeUndefined();
  expect(checkQuery(HEX, 'post', false)?.target).toEqual({ k: 'eventId', id: HEX });
  expect(checkQuery(HEX.toUpperCase(), 'person', false)?.target).toEqual({
    k: 'pubkey',
    pubkey: HEX,
  });
  expect(checkQuery(' Alice@Example.com ', 'name', true)).toEqual({
    mode: 'resolve-https',
    target: { k: 'nip05', name: 'alice@example.com' },
  });
  expect(checkQuery('alice@wallet.example', 'lightning', false)?.mode).toBe('cache-only');
  expect(checkQuery('note1abc', 'post', true)?.mode).toBe('cache-only'); // posts and keys never fetch
  expect(checkDomain('example.com', 'name')).toBe('example.com');
  expect(checkDomain('a@b.example', 'post')).toBe('');
});

it('says each failure in its own plain words, naming the server', () => {
  const s: CheckSubject = {
    kind: 'name',
    subject: 'a@x.example',
    domain: 'x.example',
    asked: true,
  };
  const words = [
    checkErrorText({ k: 'fetch-blocked-or-network' }, s),
    checkErrorText({ k: 'invalid-document' }, s),
    checkErrorText({ k: 'mapping-mismatch' }, s),
    checkErrorText({ k: 'http-status', status: 404 }, s),
    checkErrorText({ k: 'http-status', status: 500 }, s),
    checkErrorText({ k: 'timeout' }, s),
  ];
  expect(new Set(words).size).toBe(words.length);
  for (const text of words) expect(text).toContain('x.example');
  expect(words[0]).toMatch(/CORS/);
  expect(words[4]).toContain('500');
  for (const lang of ['en', 'ja'] as const) {
    setLang(lang);
    const missing = checkVerdict(
      done({
        k: 'reference',
        reference: { k: 'event', id: HEX },
        evidence: {
          availability: 'not-retained',
          event: null,
          observations: [],
          coverage: 'retained-positive-only',
        },
      }),
      { ...s, kind: 'post', domain: '', asked: false },
    );
    expect(missing.text).toMatch(
      lang === 'en' ? /No relay was asked/ : /リレーには問い合わせていない/,
    );
  }
});

it('asks the named server, shows the answer, and keeps relay lines as observations only', () => {
  const s = setup();
  fill(s.field, 'aoi@example.jp');
  expect(s.go.textContent).toBe('Ask example.jp');
  s.go.click();
  expect(s.queries[0]).toEqual({
    mode: 'resolve-https',
    target: { k: 'nip05', name: 'aoi@example.jp' },
  });
  expect(s.el.querySelector('.check-card.pending')?.textContent).toContain('Asking example.jp');
  expect(s.go.disabled).toBe(true);
  s.push(
    done(
      {
        k: 'nip05',
        binding: { mapping: HEX, claim: 'mismatch', status: { k: 'fresh' }, observedAtMs: 1 },
      },
      2,
    ),
  );
  const card = s.el.querySelector('.check-card')!;
  expect(card.textContent).toContain('names another address');
  expect(card.querySelector('.check-verdict.warn')).not.toBeNull();
  [...card.querySelectorAll('button')].find((b) => b.textContent === 'Open profile')?.click();
  expect(s.open).toHaveBeenCalledWith('profile', { pubkey: HEX });
  fill(s.field, `nostr:note1${'q'.repeat(58)}`);
  expect(s.el.querySelector('.pkind.on')?.textContent).toBe('Post');
  s.go.click();
  expect(s.queries[1]?.mode).toBe('cache-only');
  s.push(
    done({
      k: 'reference',
      reference: { k: 'event', id: HEX },
      evidence: {
        availability: 'held',
        event: { id: HEX, pubkey: PUBKEY, kind: 1, createdAt: 1_765_000_000 },
        observations: [{ relay: 'wss://relay.example.jp' }],
        coverage: 'retained-positive-only',
      },
    }),
  );
  const text = s.el.querySelector('.check-card')?.textContent ?? '';
  expect(text).toContain('wss://relay.example.jp');
  expect(text).toContain('none was asked now');
});

it('closes on hide, unmount and account change, and drops the answer with the account', () => {
  const s = setup();
  fill(s.field, 'aoi@example.jp');
  s.go.click();
  s.visible.set(false);
  expect(s.closed).toHaveBeenCalledTimes(1);
  s.visible.set(true);
  expect(s.el.querySelector('.check-card')?.textContent).toContain('Stopped');
  s.go.click();
  s.push(done({ k: 'restricted' }, 2));
  expect(s.el.querySelector('.check-card')).not.toBeNull();
  s.go.click();
  s.accounts.set({
    active: 'c'.repeat(64),
    accounts: [account({ author: { pubkey: 'c'.repeat(64), npub: 'npub1c', name: 'C' } })],
  });
  expect(s.closed).toHaveBeenCalledTimes(2);
  expect(s.el.querySelector('.check-card')).toBeNull();
  s.push(done({ k: 'restricted' }, 2)); // a late answer for the old account draws nothing
  expect(s.el.querySelector('.check-card')).toBeNull();
  s.go.click();
  s.unmount();
  expect(s.closed).toHaveBeenCalledTimes(3);
});

it('never sends or keeps a pasted secret key, and asks a visitor to sign in', () => {
  const s = setup();
  fill(s.field, 'nsec1abcdef');
  expect(s.go.disabled).toBe(true);
  expect(s.el.querySelector('.check-note.warn')).not.toBeNull();
  s.field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  expect(s.start).not.toHaveBeenCalled();
  expect(loadViewState<{ text?: string }>(s.env.instance).text).toBe('');
  s.accounts.set({ accounts: [] });
  expect(s.el.querySelector('.check-field')).toBeNull();
  expect(s.el.textContent).toContain('need an account');
});
