// Both mode: keep the preview's corresponding top-level engine block visible, without moving the tile.
export function createFollow(
  source: { topLine(y: number): number },
  area: HTMLTextAreaElement,
  tile: HTMLElement,
  bar: HTMLElement,
  preview: HTMLElement,
  both: () => boolean,
  signal: AbortSignal,
) {
  let line = 1;
  let held = false;
  let expectedTop = preview.scrollTop;
  let queued = 0;
  let composing = false;
  const sync = (): void => {
    if (!both() || held || composing) return;
    const blocks = preview.querySelectorAll<HTMLElement>('.aprose > [data-line]');
    if (!blocks.length) return;
    let target = blocks[0];
    for (const b of blocks) {
      if (Number(b.dataset.line) > line) break;
      target = b;
    }
    if (!target) return;
    const box = target.getBoundingClientRect();
    const pane = preview.getBoundingClientRect();
    if (box.top < pane.top || box.bottom > pane.bottom) {
      preview.scrollTop += box.top - pane.top - 12;
      expectedTop = preview.scrollTop;
    }
  };
  const caret = (): void => {
    if (composing) return;
    line = 1;
    const value = area.value;
    const end = area.selectionDirection === 'backward' ? area.selectionStart : area.selectionEnd;
    for (let i = 0; i < end; i++) if (value.charCodeAt(i) === 10) line++;
    sync();
  };
  const queueCaret = (): void => {
    cancelAnimationFrame(queued);
    queued = requestAnimationFrame(caret);
  };
  const release = (): void => {
    held = false;
    queueCaret();
  };
  area.addEventListener(
    'compositionstart',
    () => {
      composing = true;
    },
    { signal },
  );
  area.addEventListener(
    'compositionend',
    () => {
      composing = false;
      release();
    },
    { signal },
  );
  area.addEventListener(
    'input',
    (e) => {
      if (!(e as InputEvent).isComposing) release();
    },
    { signal },
  );
  area.addEventListener(
    'keydown',
    (e) => {
      if (!e.isComposing) release();
    },
    { signal },
  );
  area.addEventListener('select', queueCaret, { signal });
  area.addEventListener('click', queueCaret, { signal });
  tile.addEventListener(
    'scroll',
    () => {
      if (!both() || composing) return;
      line = source.topLine(
        Math.max(tile.getBoundingClientRect().top, bar.getBoundingClientRect().bottom),
      );
      sync();
    },
    { signal, passive: true },
  );
  // The native scrollbar does not necessarily send a pointer event to the page.
  preview.addEventListener(
    'scroll',
    () => {
      if (!both()) return;
      if (Math.abs(preview.scrollTop - expectedTop) > 1) held = true;
      expectedTop = preview.scrollTop;
    },
    { signal, passive: true },
  );
  // Pointer/keyboard/wheel gestures on the preview are the reader's own scroll, not our scrollTop writes.
  for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    preview.addEventListener(
      event,
      () => {
        held = true;
      },
      { signal, passive: true },
    );
  }
  signal.addEventListener('abort', () => cancelAnimationFrame(queued), { once: true });
  return {
    sync,
    caret,
    drawn(): void {
      expectedTop = preview.scrollTop;
      sync();
    },
  };
}
