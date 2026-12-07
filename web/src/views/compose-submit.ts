import { saveViewState } from '../shared/view-state.ts';
import type { ComposeState } from './compose-draft.ts';

/** Give a restored input the identity it had before this page opened. */
export function identifyDraft(instance: string, state: ComposeState): string {
  if (!state.draftId) {
    state.draftId = crypto.randomUUID();
    saveViewState(instance, state);
  }
  return state.draftId;
}

/** Two pages can share a composer. Serialize the receipt written just before signing. */
export function dispatchDraft(instance: string, submit: () => boolean, failed: () => void): void {
  const keep = (): void => {
    if (!submit()) failed();
  };
  if (navigator.locks) {
    void navigator.locks.request(`lava89-compose:${instance}`, keep).catch(failed);
  } else keep();
}
