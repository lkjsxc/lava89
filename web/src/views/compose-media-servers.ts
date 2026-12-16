// How a failed attachment's server picker names each server: its host and what this session knows of it.
import type { ServerRow } from '../engine/protocol.ts';
import { hostOf } from '../shared/address.ts';
import { t } from '../shared/i18n.ts';
import { failureText } from './can.ts';

export function serverWords() {
  let verdicts: readonly ServerRow[] = [];
  const label = (url: string): string => {
    const r = verdicts.find((v) => v.url === url);
    const status =
      r?.checked && !r.ok
        ? t('servers.down')
        : r?.protocol === 'nip96'
          ? 'NIP-96'
          : r?.protocol === 'blossom'
            ? 'Blossom'
            : t('servers.unconfirmed');
    return `${hostOf(url)} · ${status}`;
  };
  return {
    label,
    draw(option: HTMLOptionElement): void {
      const row = verdicts.find((r) => r.url === option.value);
      option.textContent = label(option.value);
      option.className = row?.checked ? (row.ok ? '' : 'bad') : 'muted';
      option.title = row?.error ? failureText(row.error) : '';
    },
    set(rows: readonly ServerRow[]): void {
      verdicts = rows;
    },
  };
}
