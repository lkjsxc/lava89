// What failed and why, in words a reader can act on. The engine sends a stable `code` and, in `message`, either
// its own finer code (a bare kebab-case word such as `storage-write-failed`) or words from outside (a relay, a
// server, the signer). A finer code is worded through `reason.*` when the table has it and is never shown raw;
// outside words are quoted after the reason, because they are the only account of why a relay or server refused.
import type { Action, Failure } from '../engine/protocol.ts';
import { hasKey, type Key, t } from '../shared/i18n.ts';

const ENGINE_CODE = /^[a-z][a-z0-9-]*$/;

/** The reason alone: one or two calm sentences, ending with what to do where there is something to do. */
export function failureReason(e: Failure | undefined): string {
  if (e?.code === 'cancelled') return t('signer.cancelled');
  const finer = e?.message && ENGINE_CODE.test(e.message) ? e.message : undefined;
  const reason = finer && finer !== e?.code ? `reason.${finer}` : undefined;
  const why = t(reason && hasKey(reason) ? reason : (`error.${e?.code ?? 'internal'}` as Key));
  const said = e?.message && !finer ? e.message.trim() : '';
  return said ? t('fail.said', { why, said }) : why;
}

/** `what`: the thing that did not happen ("Your reaction was not sent"), named before the reason. */
export const failureText = (e: Failure | undefined, what?: Key): string =>
  what && e?.code !== 'cancelled'
    ? t('fail.line', { what: t(what), why: failureReason(e) })
    : failureReason(e);

/** Why an upload did not finish. A media server's own words (401/403 `rejected`) are not a relay's refusal, and
 *  `too-large` there is either the server's size limit (413) or four uploads already running in the Worker, which
 *  share one code, so the words name both. `message` carries the server address there, never words to quote. */
export function uploadFailure(e: Failure | undefined, noServer: Key = 'upload.noServer'): string {
  if (e?.code === 'not-found' && !e.message) return t(noServer);
  if (e?.code === 'signer-missing') return t('upload.signerMissing');
  if (e?.code === 'rejected') return t('upload.refused');
  if (e?.code === 'too-large') return t('upload.tooLarge');
  return failureText(e ? { code: e.code } : undefined);
}

/** The thing an action would have done, for the line that says it did not happen. */
export function actionWhat(action: Action): Key | undefined {
  switch (action.a) {
    case 'publish':
      switch (action.what.k) {
        case 'note':
          return 'fail.what.post';
        case 'repost':
          return 'fail.what.repost';
        case 'reaction':
        case 'nappletReaction':
          return 'fail.what.reaction';
        case 'vote':
          return 'fail.what.vote';
        case 'nappletUnreact':
          return 'fail.what.unreact';
        case 'delete':
          return action.what.of === 'reaction'
            ? 'fail.what.unreact'
            : action.what.of === 'repost'
              ? 'fail.what.unrepost'
              : 'actionWindow.failed.delete';
        default:
          return 'fail.what.publish';
      }
    case 'follow':
      return action.on ? 'actionWindow.failed.follow' : 'actionWindow.failed.unfollow';
    case 'follow.many':
      return 'fail.what.followMany';
    case 'mute':
    case 'mute.edit':
      return 'fail.what.mutes';
    case 'bookmark':
      return action.on ? 'fail.what.bookmark' : 'actionWindow.failed.bookmark';
    case 'pin':
      return action.on ? 'fail.what.pin' : 'actionWindow.failed.unpin';
    case 'petname.set':
      return 'fail.what.petname';
    case 'profile.save':
      return 'fail.what.profile';
    case 'relays.save':
      return 'fail.what.relays';
    case 'servers.save':
      return 'fail.what.servers';
    case 'channel.join':
      return action.on ? 'fail.what.join' : 'fail.what.leave';
    case 'channel.save':
      return 'fail.what.channel';
    case 'dm.send':
      return 'fail.what.message';
    case 'upload':
      return 'fail.what.upload';
    case 'media.delete':
      return 'fail.what.mediaDelete';
    case 'emoji.set':
    case 'emoji.edit':
      return 'fail.what.emoji';
    default:
      return undefined;
  }
}
