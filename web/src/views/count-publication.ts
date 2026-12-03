import type { ActResult } from '../engine/client.ts';
import type { Action } from '../engine/protocol.ts';
import { t } from '../shared/i18n.ts';
import { type CountAction, sendCountAction } from './count-actions.ts';
import { toast } from './parts.ts';
import { quickText } from './quick-reaction.ts';
import type { ViewEnv } from './registry.ts';

type Publication = Extract<Action, { a: 'publish' }>;

export function publishCountAction(
  env: ViewEnv,
  id: string,
  what: CountAction,
  action: Publication,
  done: (r: ActResult) => void,
  removing = false,
): void {
  const offerUndo =
    !removing && env.settings.get().reactionGrace
      ? (cancel: () => void) =>
          toast(
            env.layer,
            what.k === 'repost'
              ? t('undo.reposted')
              : t('undo.reacted', { emoji: quickText(what) }),
            cancel,
          )
      : undefined;
  void sendCountAction(
    action.as,
    id,
    what,
    () => env.engine.act(action),
    done,
    removing,
    offerUndo,
  );
}
