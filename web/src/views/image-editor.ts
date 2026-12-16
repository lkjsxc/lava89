// The picture editor (docs/design.md#writing-and-acting): crop to a shape, a quarter turn and a mirror before a
// picture uploads, by finger, mouse or keyboard. Modelled on the editors people reach for before posting (X,
// Bluesky, Telegram, Signal): those few edits, the picture on a dark stage, Cancel and Done at the top. It reads the
// chosen file and gives back a copy only on Done; Cancel, Escape and closing keep everything as it was.
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { icon } from '../shared/icons.ts';
import {
  ASPECTS,
  type Aspect,
  type Edit,
  fitShape,
  fractionRatio,
  fresh,
  type Handle,
  mirror,
  move,
  outputSize,
  type Rect,
  resize,
  shownSize,
  turnLeft,
  untouched,
} from './image-edit-geometry.ts';
import { drawShown, editedCopy } from './image-edit-render.ts';

/** Done's answer: the file to upload and the edit that made it (none when it is the chosen file itself). */
export type Edited = { file: File; edit: Edit | undefined };

const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const SMALLEST = 32; // px on screen: the least crop that can still be held and seen
const STEP = 0.02; // of the picture, per arrow key
const PAD = 20; // px around the picture, so a handle at its edge stays whole

/** Opens the editor on `source`, starting from `start` (an earlier edit of the same file). */
export function openImageEditor(source: File, start?: Edit): Promise<Edited | undefined> {
  const before = document.activeElement as HTMLElement | null;
  let edit: Edit = start ? structuredClone(start) : fresh();
  let answer: Edited | undefined;
  let ready = false;
  let saving = false;
  const url = URL.createObjectURL(source);
  const img = new Image();

  const canvas = h('canvas', { class: 'imged-pic', 'aria-hidden': 'true' });
  const hole = h('div', { class: 'imged-hole' });
  const crop = h(
    'div',
    { class: 'imged-crop', tabindex: 0, role: 'group', 'aria-label': t('imgedit.crop') },
    h('i', { class: 'imged-grid' }),
    ...HANDLES.map((d) => h('span', { class: `imged-h imged-${d}`, 'data-h': d })),
  );
  const frame = h(
    'div',
    { class: 'imged-frame' },
    canvas,
    h('div', { class: 'imged-shade' }, hole),
    crop,
  );
  const stage = h('div', { class: 'imged-stage' }, frame);
  const line = h('p', { class: 'imged-line error', role: 'status' });
  const size = h('span', { class: 'imged-size' });
  const cancel = h(
    'button',
    { class: 'btn', type: 'button', onclick: () => dialog.close() },
    t('imgedit.cancel'),
  );
  const ok = h(
    'button',
    { class: 'btn primary', type: 'button', disabled: true, onclick: () => void done() },
    t('imgedit.done'),
  );
  const shapes = ASPECTS.map((a) =>
    h(
      'button',
      { class: 'chip', type: 'button', role: 'radio', 'data-a': a, onclick: () => shape(a) },
      t(`imgedit.${a}` as Key),
    ),
  );
  const tool = (name: 'turn' | 'flip', label: Key, run: () => void): HTMLButtonElement =>
    h(
      'button',
      { class: 'btn imged-tool', type: 'button', 'data-t': name, onclick: run },
      icon(name),
      h('span', null, t(label)),
    );
  const reset = h(
    'button',
    { class: 'btn imged-tool', type: 'button', 'data-t': 'reset', onclick: () => redo(fresh()) },
    t('imgedit.reset'),
  );
  const dialog = h(
    'dialog',
    { class: 'imged', 'aria-label': t('imgedit.title') },
    h('div', { class: 'imged-head' }, cancel, h('h2', null, t('imgedit.title')), ok),
    stage,
    h(
      'div',
      { class: 'imged-tools' },
      h(
        'div',
        { class: 'imged-shapes', role: 'radiogroup', 'aria-label': t('imgedit.shape') },
        shapes,
      ),
      h(
        'div',
        { class: 'imged-acts' },
        tool('turn', 'imgedit.turn', () => redo(refit(turnLeft(edit)))),
        tool('flip', 'imgedit.flip', () => redo(mirror(edit))),
        reset,
        size,
      ),
      line,
    ),
  );

  const shown = (e: Edit = edit): [number, number] =>
    shownSize(img.naturalWidth, img.naturalHeight, e.turns);
  const ratio = (e: Edit = edit): number | undefined => fractionRatio(e.aspect, ...shown(e));
  // A turn swaps a fixed shape's sides (16:9 would frame 9:16); the chosen shape is kept instead.
  const refit = (e: Edit): Edit =>
    e.aspect === 'portrait' || e.aspect === 'wide' ? { ...e, crop: fitShape(e.crop, ratio(e)) } : e;
  const say = (key?: Key): void => {
    line.textContent = key ? t(key) : '';
  };

  /** Places the crop and the words that follow it; cheap enough for every pointer move. */
  const paint = (): void => {
    const c = edit.crop;
    for (const el of [hole, crop])
      Object.assign(el.style, {
        left: `${c.x * 100}%`,
        top: `${c.y * 100}%`,
        width: `${c.w * 100}%`,
        height: `${c.h * 100}%`,
      });
    const out = outputSize(img.naturalWidth, img.naturalHeight, edit);
    size.textContent = ready ? t('imgedit.size', { w: out.w, h: out.h }) : '';
    for (const b of shapes) b.setAttribute('aria-checked', String(b.dataset.a === edit.aspect));
    reset.disabled = !ready || (untouched(edit) && edit.aspect === 'free');
  };
  /** Sizes the picture to the stage and draws it; on open, on a turn or mirror, and when the window resizes. */
  const layout = (): void => {
    if (!ready) return;
    const [sw, sh] = shown();
    const room = stage.getBoundingClientRect();
    const k = Math.min((room.width - PAD * 2) / sw, (room.height - PAD * 2) / sh);
    const fw = Math.max(1, Math.round(sw * Math.max(k, 0)));
    const fh = Math.max(1, Math.round(sh * Math.max(k, 0)));
    frame.style.width = `${fw}px`;
    frame.style.height = `${fh}px`;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(fw * dpr);
    canvas.height = Math.round(fh * dpr);
    drawShown(img, edit, canvas);
    paint();
  };
  const redo = (next: Edit): void => {
    edit = next;
    say();
    layout();
  };
  const shape = (a: Aspect): void => {
    const next = { ...edit, aspect: a };
    edit = a === 'free' ? next : { ...next, crop: fitShape(edit.crop, ratio(next)) };
    paint();
  };
  const smallest = (): [number, number] => {
    const box = frame.getBoundingClientRect();
    return [Math.min(SMALLEST / box.width, 1), Math.min(SMALLEST / box.height, 1)];
  };
  const done = async (): Promise<void> => {
    if (!ready || saving) return;
    if (untouched(edit)) {
      answer = { file: source, edit: undefined };
      return dialog.close();
    }
    saving = true;
    ok.disabled = true;
    ok.textContent = t('imgedit.saving');
    const file = await editedCopy(img, source, edit).catch(() => undefined);
    saving = false;
    ok.disabled = false;
    ok.textContent = t('imgedit.done');
    if (!dialog.open) return;
    if (!file) return say('imgedit.saveFailed');
    answer = { file, edit: structuredClone(edit) };
    dialog.close();
  };

  // One finger or the mouse: the inside moves the crop, a corner or an edge resizes it.
  let held: { id: number; handle?: Handle; x: number; y: number; from: Rect } | undefined;
  crop.addEventListener('pointerdown', (e) => {
    if (!ready || held || e.button > 0) return;
    const handle = (e.target as HTMLElement).dataset.h as Handle | undefined;
    held = { id: e.pointerId, handle, x: e.clientX, y: e.clientY, from: { ...edit.crop } };
    crop.setPointerCapture(e.pointerId);
    crop.classList.add('held');
    e.preventDefault(); // no text selection or native drag; the keys follow the crop instead
    crop.focus({ preventScroll: true });
  });
  crop.addEventListener('pointermove', (e) => {
    if (!held || e.pointerId !== held.id) return;
    const box = frame.getBoundingClientRect();
    const dx = (e.clientX - held.x) / box.width;
    const dy = (e.clientY - held.y) / box.height;
    const [mw, mh] = smallest();
    edit = {
      ...edit,
      crop: held.handle
        ? resize(held.from, held.handle, dx, dy, ratio(), mw, mh)
        : move(held.from, dx, dy),
    };
    paint();
  });
  const release = (e: PointerEvent): void => {
    if (held?.id !== e.pointerId) return;
    held = undefined;
    crop.classList.remove('held');
  };
  for (const kind of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    crop.addEventListener(kind, release);
  // Arrow keys move it; with Shift they move its right or bottom edge.
  crop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') return void done();
    const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      e.key
    ];
    if (!way || !ready) return;
    e.preventDefault();
    const [dx, dy] = [(way[0] ?? 0) * STEP, (way[1] ?? 0) * STEP];
    const [mw, mh] = smallest();
    edit = {
      ...edit,
      crop: e.shiftKey
        ? resize(edit.crop, dx ? 'e' : 's', dx, dy, ratio(), mw, mh)
        : move(edit.crop, dx, dy),
    };
    paint();
  });
  dialog.addEventListener('cancel', (e) => void (saving && e.preventDefault()));
  const resized = new ResizeObserver(() => layout());

  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        resized.disconnect();
        URL.revokeObjectURL(url);
        dialog.remove();
        if (before?.isConnected) before.focus({ preventScroll: true });
        resolve(answer);
      },
      { once: true },
    );
    document.body.append(dialog);
    dialog.showModal();
    paint();
    img.src = url;
    img.decode().then(
      () => {
        if (!dialog.open) return;
        ready = true;
        ok.disabled = false;
        dialog.classList.add('ready');
        resized.observe(stage);
        layout();
        crop.focus({ preventScroll: true });
      },
      () => say('imgedit.openFailed'),
    );
  });
}
