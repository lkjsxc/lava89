// The Zaps tab: a live flow of zap receipts (docs/design.md#zaps-tab).
export const zapsEn = {
  'view.zaps': 'Zaps',
  'view.zaps.hint': 'Zaps as they happen: who zapped whom, how much',
  'zaps.unsupported': 'This version of lava89 is too old to show zaps.',
  'zaps.scope': 'Whose zaps',
  'zaps.global': 'Everyone',
  'zaps.following': 'Following',
  'zaps.me': 'Me',
  'zaps.total': '{count} zaps · {amount} sats',
  'zaps.total.hint': 'Total of the zaps listed here',
  'zaps.board': 'Most zapped',
  'zaps.board.hint': 'Who received the most sats among the zaps listed here',
  'zaps.board.person': '{name}: {count} zaps · {amount} sats',
  'zaps.basis':
    'Only zaps confirmed by the recipient’s own wallet server are counted. Its receipt is not proof of payment.',
  'zaps.unconfirmed': 'Unconfirmed among the latest receipts: {count}',
  'zaps.unconfirmed.hint':
    'Of the latest receipts received for this view: not checked yet, or not signed by the recipient’s own wallet server. They are neither listed nor counted.',
  'zaps.to': 'to',
  'zap.unverified': 'Unverified',
  'zap.unverified.hint':
    'The recipient’s wallet server could not be asked, so nobody confirms this zap or its amount. It is not in any total.',
  'zap.toProfile': 'For the profile',
  'zaps.profile': 'Zapped profile',
  'zaps.empty':
    'No confirmed zaps yet. New ones appear here once the recipient’s wallet server confirms them.',
};
