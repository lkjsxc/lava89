// A narrow screen: the width where tabs already narrow alike (ui.css `.tab`) and the phone layout begins.
export const NARROW = '(max-width: 759px)';
export const narrowNow = (): boolean => globalThis.matchMedia?.(NARROW).matches ?? false;
