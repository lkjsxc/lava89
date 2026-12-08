export function send(args, log) {
  const to = args.at(-2);
  log({ command: 'mail', id: args[args.indexOf('--id') + 1], to, text: args.at(-1),
    kind: args[args.indexOf('--kind') + 1], unlessClosed: args.includes('--unless-closed') });
  if (process.env.LAVA89_SHIP_TEST_MAIL_CLOSED === to) {
    const reason = to.startsWith('chatgpt:') ? 'stream_closed' : 'recipient_closed';
    console.log(JSON.stringify({ outcome: 'refused', reason }));
    process.exit(2);
  }
  if (process.env.LAVA89_SHIP_TEST_MAIL_FAILURE === to) {
    console.error(JSON.stringify({ outcome: 'refused', reason: 'core_unavailable' }));
    process.exit(2);
  }
  if (process.env.LAVA89_SHIP_TEST_MAIL_CONFLICT === to) {
    console.error(JSON.stringify({ outcome: 'refused', reason: 'command_id_conflict' }));
    process.exit(2);
  }
  if (process.env.LAVA89_SHIP_TEST_MAIL_PENDING === to)
    console.log(JSON.stringify({ outcome: 'queued', reason: 'awaiting_core' }));
  else
    console.log(JSON.stringify({ outcome: 'admitted', mail_id: args[args.indexOf('--id') + 1] }));
}
