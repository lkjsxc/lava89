import { afterEach, expect, it } from 'vitest';
import { setLang, t } from '../src/shared/i18n.ts';
import { actControls } from '../src/views/act-controls.ts';
import { act, actionRow } from '../src/views/note-actions.ts';
import { note, targetAct } from './acts-fixture.ts';
import { success, tick, vaultEnv } from './vault-ui-fixture.ts';

afterEach(() => {
  setLang('en');
  document.body.replaceChildren();
});

it.each(['en', 'ja'] as const)(
  'reports the same failure from note and act controls in %s',
  async (lang) => {
    const x = vaultEnv();
    setLang(lang);
    const row = note();
    const ordinary = actionRow(row, x.env)!;
    const nested = actControls(targetAct(), x.env);
    x.el.append(ordinary, nested);
    try {
      for (const [code, expected] of [
        ['cancelled', t('signer.cancelled')],
        ['signer-timeout', `${t('dm.fail.timeout')}: fixture detail`],
        ['offline', `${t('error.offline')}: fixture detail`],
      ] as const) {
        x.act.mockResolvedValue(success({ ok: false, error: { code, message: 'fixture detail' } }));
        for (const button of [
          ordinary.querySelector<HTMLElement>('.a-heart')!,
          nested.querySelector<HTMLElement>('.actx-react')!,
        ]) {
          button.click();
          await tick();
          expect(x.env.layer.querySelector('.toast')?.textContent).toBe(expected);
          x.env.layer.replaceChildren();
        }
        expect(await act(x.env, (as) => ({ a: 'bookmark', as, id: row.id, on: true }))).toBe(false);
        expect(x.env.layer.querySelector('.toast')?.textContent).toBe(expected);
        x.env.layer.replaceChildren();
      }
    } finally {
      x.dispose();
    }
  },
);
