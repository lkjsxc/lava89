// One pointer owns the preview. Tab drops can resolve against a redraw, but a divider
// needs its starting cells to remain in place until the pointer releases them.
// Relay reads can finish on the wire while the workspace waits to reconcile their records.
export function createLayoutGesture() {
  let held: { beforeApply?: Promise<void>; cancel(): void } | undefined;
  return {
    beforeApply: () => held?.beforeApply,
    cancel: () => held?.cancel(),
    begin(kind: 'resize' | 'tab', cancel: () => void) {
      if (held) return;
      let finish: (() => void) | undefined;
      const beforeApply =
        kind === 'resize'
          ? new Promise<void>((done) => {
              finish = done;
            })
          : undefined;
      const owner = { beforeApply, cancel };
      held = owner;
      return () => {
        if (held === owner) held = undefined;
        finish?.();
      };
    },
  };
}
export type LayoutGesture = ReturnType<typeof createLayoutGesture>;
