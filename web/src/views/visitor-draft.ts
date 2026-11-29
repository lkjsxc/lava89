// A visitor's unsent Post goes with them when they sign in (owner, 2026-11-29: posting signed out must not lose what
// was written). Signing in swaps to the reader's own layout, which would leave the text behind in the visitor's; so
// the visitor's Post hands its text over once, and is emptied, the moment the account arrives.
import { ability } from './can.ts';
import type { ComposeState } from './compose-draft.ts';
import type { ViewEnv } from './registry.ts';

export type Carried = Pick<ComposeState, 'text' | 'cw' | 'emoji' | 'mentions'>;
type Take = () => Carried | undefined;
const holders = new Set<Take>(); // bound: one per mounted visitor Post

/** Registers a Post (`plain`: not a reply's or a channel's field) mounted signed out. Returns its release. */
export function holdVisitorDraft(
  env: ViewEnv,
  plain: boolean,
  state: ComposeState,
  area: HTMLTextAreaElement,
  save: () => void,
): () => void {
  if (!plain || ability(env.engine) !== 'signed-out') return () => {};
  const take: Take = () => {
    const text = area.value;
    if (!text.trim()) return undefined;
    const carried: Carried = { text, cw: state.cw, emoji: state.emoji, mentions: state.mentions };
    area.value = state.text = '';
    state.cw = state.emoji = undefined;
    state.mentions = [];
    save();
    return carried;
  };
  holders.add(take);
  return () => void holders.delete(take);
}

/** The first visitor Post with text, emptied as it is taken. */
export function takeVisitorDraft(): Carried | undefined {
  for (const take of holders) {
    const carried = take();
    if (carried) return carried;
  }
  return undefined;
}
