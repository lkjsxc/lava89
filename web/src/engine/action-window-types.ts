import type { Engine } from './client.ts';
import type { Action } from './protocol.ts';

const ACTION_WINDOW_VERSION = 30;
export const supportsActionWindows = (info: { engine: string; version: number } | null): boolean =>
  info !== null && info.engine !== 'mock' && info.version >= ACTION_WINDOW_VERSION;
export const hasActionWindows = (engine: Engine): boolean =>
  !!engine.actionWindows && supportsActionWindows(engine.info.get());

export type ActionWindowLabel = {
  verb:
    | 'mute'
    | 'unmute'
    | 'follow'
    | 'followMany'
    | 'unfollow'
    | 'delete'
    | 'unpin'
    | 'bookmark'
    | 'emoji';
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
    case 'follow.many':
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
