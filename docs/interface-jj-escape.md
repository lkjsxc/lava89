# Keyboard: jj leaves a text field

## Purpose

Owner request and lead design, 2026-12-04. Settings, Keyboard, defaults off.
Two unmodified lowercase j presses within 300 ms leave the field and focus
its tab as Escape does. The first j is a native insertion with a separate
undo transaction; the second undoes just that insertion and is not typed.
Normal typing, a selection replacement, repeat, IME input, pointer presses
and other key presses cannot complete the pair. Outside a field J retains
its existing navigation meaning. Plain text inputs, textareas and plain
single-text-node contenteditable hosts support the pair; rich editing hosts
and controls without a native selection API do not.
