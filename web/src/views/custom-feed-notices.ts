import { type Key, t } from '../shared/i18n.ts';

export const REFUSALS: Readonly<Record<string, Key>> = {
  invalid: 'custom.invalid',
  size: 'custom.size',
  depth: 'custom.depth',
  nodes: 'custom.nodes',
  wants: 'custom.wants',
  authors: 'custom.authors',
  relays: 'custom.relayLimit',
};
const STATES: Readonly<Record<string, Key>> = {
  account: 'custom.account',
  'search-relays': 'custom.searchRelays',
};
const LABELS: Readonly<Record<string, Key>> = {
  'list-mappings': 'custom.listMappings',
  'list-kind': 'custom.listKind',
  unknown: 'custom.unknown',
};
export function customNotices(codes: readonly string[]): string {
  const known = codes.filter((code) => REFUSALS[code] || STATES[code]);
  const unsupported = codes.filter((code) => !known.includes(code));
  return [
    ...known.map((code) => t(REFUSALS[code] ?? STATES[code]!)),
    ...(unsupported.length
      ? [
          t('custom.previewNotice', {
            parts: unsupported.map((code) => (LABELS[code] ? t(LABELS[code]) : code)).join(', '),
          }),
        ]
      : []),
  ].join(' ');
}
