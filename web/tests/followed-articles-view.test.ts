// The followed list of the Articles home asks for older rows as the reader nears the end, once per boundary, and
// says so plainly when nobody followed has written (or when signed out).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Row } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createFollowedArticles } from '../src/views/followed-articles.ts';
import { PUBKEY, vaultEnv } from './vault-ui-fixture.ts';

type Handlers = { rows(rows: Row[], top: boolean, bottom: boolean): void; state(s: object): void };
function setup() {
  const x = vaultEnv({ signer: 'local' });
  const windows: unknown[][] = [];
  let handlers: Handlers | undefined;
  x.env.engine.open = vi.fn((_q: unknown, h: Handlers) => {
    handlers = h;
    return {
      id: 'x',
      window: (...a: unknown[]) => windows.push(a),
      visible() {},
      close() {},
    };
  }) as never;
  const list = document.createElement('div');
  x.el.append(list);
  const followed = createFollowedArticles(x.el, list, x.env, () => {});
  return { ...x, list, windows, followed, handlers: () => handlers! };
}
const note = (n: number): Row => ({ kind: 'note', key: `n${n}` }) as unknown as Row;
beforeEach(() => setLang('en'));
afterEach(() => document.body.replaceChildren());

it('asks for one older page when the reader is near the end, and not again for the same end', async () => {
  const x = setup();
  x.followed.open({ source: 'home', account: PUBKEY, show: 'articles' });
  expect(x.windows).toEqual([['top', 0, 60]]);
  for (const [k, v] of Object.entries({ clientHeight: 800, scrollHeight: 1500, scrollTop: 600 }))
    Object.defineProperty(x.el, k, { value: v, configurable: true });
  x.handlers().rows(
    Array.from({ length: 60 }, (_, i) => note(i)),
    true,
    false,
  );
  await new Promise((r) => requestAnimationFrame(r));
  expect(x.windows.at(-1)).toEqual(['top', 0, 120]);
  x.el.dispatchEvent(new Event('scroll'));
  await new Promise((r) => requestAnimationFrame(r));
  expect(x.windows).toHaveLength(2);
  x.followed.dispose();
});

it('does not ask when the engine says the list ends', async () => {
  const x = setup();
  x.followed.open({ source: 'home', account: PUBKEY, show: 'articles' });
  Object.defineProperty(x.el, 'clientHeight', { value: 800, configurable: true });
  x.handlers().rows([note(1)], true, true);
  await new Promise((r) => requestAnimationFrame(r));
  expect(x.windows).toHaveLength(1);
  x.handlers().state({ phase: 'done' });
  expect(x.followed.empty()).toBe(true); // answered, and no row is an article
  x.followed.dispose();
});
