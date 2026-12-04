import type { Engine } from './client.ts';
import type { Action } from './protocol.ts';

export const ACTION_WINDOW_VERSION = 29;
export const hasActionWindows = (engine: Engine): boolean =>
  !!engine.actionWindows && (engine.info.get()?.version ?? 0) >= ACTION_WINDOW_VERSION;

export type ActionWindowLabel = {
  verb: 'mute' | 'unmute' | 'follow' | 'unfollow' | 'delete' | 'unpin' | 'bookmark' | 'emoji';
  target?: string;
};

export type ActionWindowInput =
  | { t: 'action.window'; op: 'stage'; req: string; action: Action }
  | { t: 'action.window'; op: 'cancel'; req: string }
  | { t: 'action.window'; op: 'flush' }
  | { t: 'action.window'; op: 'retry'; req: string; as: string; id: string };

export type ActionWindowUpdate =
  | {
      t: 'action.window';
      phase: 'pending';
      req: string;
      account: string;
      deadline: number;
      label: ActionWindowLabel;
    }
  | { t: 'action.window'; phase: 'sending' | 'cancelled' | 'superseded'; req: string }
  | { t: 'action.window'; phase: 'snapshot'; hold: boolean };

export function stageable(action: Action): boolean {
  switch (action.a) {
    case 'follow':
    case 'mute':
    case 'mute.edit':
    case 'bookmark':
    case 'pin':
    case 'emoji.edit':
      return true;
    case 'publish':
      return action.what.k === 'delete' && (!action.what.of || action.what.of === 'note');
    default:
      return false;
  }
}
